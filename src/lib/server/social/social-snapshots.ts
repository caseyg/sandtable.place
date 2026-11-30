import { parseDocument, isScalar, isMap, isSeq } from 'yaml';
import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import type { Root, Element } from 'hast';
import { sanitizePublishingHtml } from '../../utils/sanitizeHtml';
import { publicBluesky, blueUrl } from './providers';
import { socialSnapshots, MAX_QUOTE_DEPTH, type SocialSnapshot } from '../../social-snapshots';
import { blobSha256, type SocialImageStore, type SocialVideoStore } from './social-media';
import { DeliveryError } from '../net/public-fetch';
import { safePublicFetch, publicUrl, type PublicFetcher } from '../net/public-fetch';
import { blueskyHtml } from './bluesky-richtext';

const key = '_micropubSocialSnapshots';
export class SocialSnapshotUnavailable extends Error {}

/** Preserve exact API strings without whitespace-sensitive YAML block scalars. */
export function formatSnapshotScalars(node:any):void {
 if(isScalar(node)&&typeof node.value==='string'&&(node.value.includes('\n')||/[ \t]$/.test(node.value)))node.type='QUOTE_DOUBLE';
 else if(isMap(node))for(const pair of node.items)formatSnapshotScalars(pair.value);
 else if(isSeq(node))for(const item of node.items)formatSnapshotScalars(item);
}

const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_SAVED_IMAGE_BYTES = 5 * 1024 * 1024;
function cleanHtml(html: string): string {
 const tree = fromHtml(sanitizePublishingHtml(html), { fragment: true });
 function strip(node: Root | Element) {
  node.children = node.children.filter(n => n.type !== 'element' || !['img','iframe','video','audio','source'].includes(n.tagName));
  for (const child of node.children) if(child.type === 'element') strip(child);
 }
 strip(tree); return toHtml(tree);
}
function raster(bytes: Uint8Array, type: string): boolean {
 const starts = (...magic: number[]) => magic.every((v,i)=>bytes[i] === v);
 const ascii = (a:number,b:number) => String.fromCharCode(...bytes.slice(a,b));
 return (type === 'image/png' && starts(137,80,78,71,13,10,26,10)) ||
  (type === 'image/jpeg' && starts(255,216,255)) ||
  (type === 'image/gif' && ['GIF87a','GIF89a'].includes(ascii(0,6))) ||
  (type === 'image/webp' && ascii(0,4) === 'RIFF' && ascii(8,12) === 'WEBP');
}
/** Fetching is bounded by safePublicFetch and a single deadline shared by metadata and images. */
interface Stores { image?: SocialImageStore; video?: SocialVideoStore }
async function snapshot(url: string, fetcher: PublicFetcher, signal: AbortSignal, budget: {bytes: number}, stores: Stores, previous?: SocialSnapshot, mastodonSource?: {instance:string;id:string}, depth=0, ancestors=new Set<string>()): Promise<SocialSnapshot | undefined> {
 if(depth>MAX_QUOTE_DEPTH||ancestors.has(url))return;
 const visited=new Set([...ancestors,url]);
 let quoteUrl:string|undefined;let quoteSource:{instance:string;id:string}|undefined;
 const target = publicUrl(mastodonSource?.instance ?? url);
 const get = (u: string) => { publicUrl(u); return fetcher(u, {headers:{accept:'application/json'},signal}); };
 let result: Omit<SocialSnapshot,'images'>;
 let media: {url:string;alt:string}[] = [];
 let video: {url:string;alt:string;presentation?:'gif';sha256?:string;poster?:string} | undefined;
 let avatar: string | undefined;
 let previewImage: string | undefined;
 const preview = (value: any, blue = false) => {
  if (!value || typeof (blue ? value.uri : value.url) !== 'string') return;
  try {
   result.preview = {url:publicUrl(blue ? value.uri : value.url).href, title:typeof value.title === 'string' ? value.title.slice(0,2000) : '', description:typeof value.description === 'string' ? value.description.slice(0,5000) : '', ...(!blue && typeof value.provider_name === 'string' ? {site:value.provider_name.slice(0,500)} : {})};
   const image = blue ? value.thumb : value.image;
   if(typeof image === 'string' && image) previewImage = publicUrl(image).href;
  } catch { /* Invalid preview URLs or images are omitted. */ }
 };
 const blue = target.hostname === 'bsky.app' && target.pathname.match(/^\/profile\/([^/]+)\/post\/([a-zA-Z0-9]+)\/?$/);
 const mastodon = mastodonSource ? [undefined,mastodonSource.id] : target.pathname.match(/^\/@[^/]+\/(\d+)\/?$/) ?? target.pathname.match(/^\/users\/[^/]+\/statuses\/(\d+)\/?$/) ?? target.pathname.match(/^\/web\/statuses\/(\d+)\/?$/);
 if (blue) {
  const actor = decodeURIComponent(blue[1]);
  const uri = `at://${actor}/app.bsky.feed.post/${blue[2]}`;
  const response = await get(`https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(uri)}&depth=0&parentHeight=0`);
  if([400,404,410].includes(response.status))throw new SocialSnapshotUnavailable('Original deleted');
  if(!response.ok) return;
  const data = await response.json() as any;
  const post = data?.thread?.post;
  if(['app.bsky.feed.defs#notFoundPost','app.bsky.feed.defs#blockedPost'].includes(data?.thread?.$type))throw new SocialSnapshotUnavailable('Original unavailable');
  if(typeof post?.record?.text !== 'string' || typeof post?.author?.handle !== 'string' || !post.author.handle) return;
  if(!publicBluesky(post)||!publicBluesky(post.author)||typeof post.author.did!=='string')throw new SocialSnapshotUnavailable('Original restricted');
  const profileResponse=await get(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(post.author.did)}`);
  if([404,410].includes(profileResponse.status))throw new SocialSnapshotUnavailable('Author unavailable');
  if(!profileResponse.ok)return;
  const profile=await profileResponse.json() as any;
  if(profile.did!==post.author.did||!publicBluesky(profile))throw new SocialSnapshotUnavailable('Author restricted');
  const quoted=post.record.embed?.record?.record?.uri ?? post.record.embed?.record?.uri;
  if(typeof quoted==='string')try{quoteUrl=blueUrl(quoted);}catch{}
  // Older/manual quotes are links in the text rather than native record embeds.
  // Prefer native quotes; follow only the first explicit Bluesky post link.
  if(!quoteUrl && Array.isArray(post.record.facets)) for(const facet of post.record.facets) {
   if(!Array.isArray(facet?.features)) continue;
   for(const feature of facet.features) {
    if(feature?.$type !== 'app.bsky.richtext.facet#link' || typeof feature.uri !== 'string') continue;
    try {
     const linked = publicUrl(feature.uri);
     if(linked.protocol === 'https:' && linked.hostname === 'bsky.app' && /^\/profile\/[^/]+\/post\/[a-zA-Z0-9]+\/?$/.test(linked.pathname)) {
      linked.search=''; linked.hash=''; quoteUrl=linked.href; break;
     }
    } catch { /* Malformed links remain text only. */ }
   }
   if(quoteUrl) break;
  }
  const handle = post.author.handle;
  avatar = typeof post.author.avatar === 'string' ? post.author.avatar : undefined;
  result = {version:1,url,platform:'bluesky',author:{name:post.author.displayName || handle,handle:`@${handle}`,url:`https://bsky.app/profile/${encodeURIComponent(handle)}`},published:post.record.createdAt,fetchedAt:new Date().toISOString(),html:blueskyHtml(post.record.text,post.record.facets)};
  // The record contains strong references even when parentHeight=0.
  try {
   const canonical = blueUrl(`at://${post.author.did}/app.bsky.feed.post/${blue[2]}`);
   const reply = post.record.reply;
   const thread = {post:canonical,root:reply ? blueUrl(reply.root.uri) : canonical,
    ...(reply ? {parent:blueUrl(reply.parent.uri)} : {})};
   if (socialSnapshots([{...result,images:[],thread}]).length) result.thread = thread;
  } catch { /* Malformed references do not establish a conversation relationship. */ }
  const embed = post.embed?.$type === 'app.bsky.embed.recordWithMedia#view' ? post.embed.media : post.embed;
  media = (embed?.images ?? []).slice(0,4).filter((i:any)=>typeof i.fullsize === 'string').map((i:any)=>({url:i.fullsize,alt:typeof i.alt === 'string' ? i.alt : ''}));
  preview(embed?.external, true);
  const recordEmbed = post.record.embed?.$type === 'app.bsky.embed.recordWithMedia' ? post.record.embed.media : post.record.embed;
  const cid = recordEmbed?.video?.ref?.$link;
  if(embed?.$type === 'app.bsky.embed.video#view' && typeof cid === 'string' && /^[a-zA-Z0-9]+$/.test(cid)) {
   // Resolve the author's actual PDS; bsky.social cannot serve custom-hosted blobs.
   const did = post.author.did;
   let documentUrl: string | undefined;
   if (/^did:plc:[a-z0-9]+$/.test(did)) documentUrl = `https://plc.directory/${did}`;
   else if (did.startsWith('did:web:')) {
    const [host,...path] = did.slice(8).split(':').map(decodeURIComponent);
    documentUrl = publicUrl(`https://${host}/${path.length ? path.map(encodeURIComponent).join('/') : '.well-known'}/did.json`).href;
   }
   if (documentUrl) try {
    const response = await get(documentUrl);
    const identity = response.ok ? await response.json() as any : undefined;
    const service = identity?.id === did && Array.isArray(identity.service) ? identity.service.find((s:any)=>[`${did}#atproto_pds`,'#atproto_pds'].includes(s.id) && s.type === 'AtprotoPersonalDataServer') : undefined;
    const pds = publicUrl(service?.serviceEndpoint);
    const sha256 = blobSha256(cid);
    let poster: string | undefined;
    try { if(typeof embed.thumbnail === 'string') poster = publicUrl(embed.thumbnail).href; } catch { /* No poster frame. */ }
    video = {url:new URL(`/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(did)}&cid=${encodeURIComponent(cid)}`,pds).href,alt:typeof embed.alt === 'string' ? embed.alt : '',...(embed.presentation === 'gif' ? {presentation:'gif' as const} : {}),...(sha256 ? {sha256} : {}),...(poster ? {poster} : {})};
   } catch { /* A failed lookup must not remove previously saved media. */ }
   if (!video && previous?.video) return previous;
  }
 } else if(mastodon) {
  const response = await get(`${target.origin}/api/v1/statuses/${mastodon[1]}`);
  if([404,410].includes(response.status))throw new SocialSnapshotUnavailable('Original deleted');
  if(!response.ok) return;
  const status = await response.json() as any;
  const post = status.reblog ?? status;
  if(mastodonSource && post.url !== url) return;
  // Unlisted posts deliberately excluded from this public archive.
  if(post.account?.locked !== false || post.visibility !== 'public')throw new SocialSnapshotUnavailable('Original or author restricted');
  if(typeof post.content !== 'string' || typeof post.account?.acct !== 'string')return;
  const quoted=post.quote?.state==='accepted' ? post.quote.quoted_status : undefined;
  if(typeof quoted?.url==='string'&&typeof quoted.id==='string'){quoteUrl=quoted.url;quoteSource={instance:target.origin,id:quoted.id};}
  const account = post.account;
  avatar = typeof account.avatar_static === 'string' ? account.avatar_static : account.avatar;
  const handle = account.acct.includes('@') ? `@${account.acct}` : `@${account.acct}@${target.hostname}`;
  const localId = typeof post.id === 'string' && /^\d+$/.test(post.id) ? post.id : mastodonSource?.id;
  const sourceUrl = mastodonSource && localId ? `${target.origin}/@${encodeURIComponent(account.acct).replace(/%40/g,'@')}/${localId}` : undefined;
  result = {version:1,url,...(sourceUrl ? {sourceUrl} : {}),platform:'mastodon',author:{name:account.display_name || account.acct,handle,url:publicUrl(account.url).href},published:post.created_at,fetchedAt:new Date().toISOString(),html:cleanHtml(post.content),...(post.spoiler_text ? {warning:post.spoiler_text} : {})};
  media = (post.media_attachments ?? []).slice(0,4).filter((i:any)=>i.type === 'image' && typeof i.url === 'string').map((i:any)=>({url:i.preview_url || i.url,alt:typeof i.description === 'string' ? i.description : ''}));
  // Mastodon attaches one video (or a GIF, served as a looping MP4) per post.
  const clip = (post.media_attachments ?? []).find((i:any)=>['video','gifv'].includes(i.type) && typeof i.url === 'string');
  if(clip) try {
   video = {url:publicUrl(clip.url).href,alt:typeof clip.description === 'string' ? clip.description : '',...(clip.type === 'gifv' ? {presentation:'gif' as const} : {})};
   if(typeof clip.preview_url === 'string') video.poster = publicUrl(clip.preview_url).href;
  } catch { /* Invalid media URLs are omitted. */ }
  preview(post.card);
  if(post.sensitive && !result.warning) result.warning = 'Sensitive content';
 } else return;
 const saved: SocialSnapshot = {...result,images:[]};
 if(quoteUrl&&depth<MAX_QUOTE_DEPTH)try{const quote=await snapshot(quoteUrl,fetcher,signal,budget,stores,previous?.quote,quoteSource,depth+1,visited);if(quote)saved.quote=quote;}catch{/* Missing/restricted quotes never reuse archived copies. */}
 if(!socialSnapshots([saved]).length) return;
 const storeImage = stores.image;
 if(!storeImage) return saved;
 let mediaComplete = true;
 let poster: string | undefined;
 const assets = [...(avatar ? [{url:avatar,alt:'',kind:'avatar'}] : []),...(previewImage ? [{url:previewImage,alt:'',kind:'preview'}] : []),...media.map(image=>({...image,kind:'attachment'})),...(video?.poster ? [{url:video.poster,alt:'',kind:'poster'}] : [])];
 for(const image of assets) {
  try {
   if(signal.aborted) {mediaComplete=false; break;}
   publicUrl(image.url);
   const response = await fetcher(image.url,{headers:{accept:'image/png,image/jpeg,image/webp,image/gif'},signal});
   if(!response.ok) {mediaComplete=false;continue;}
   const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
   if(Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) {await response.body?.cancel(); mediaComplete=false; continue;}
   const bytes = new Uint8Array(await response.arrayBuffer());
   if(!bytes.length || bytes.length > MAX_IMAGE_BYTES || budget.bytes + bytes.length > MAX_SAVED_IMAGE_BYTES || !raster(bytes,type)) {mediaComplete=false;continue;}
   budget.bytes += bytes.length;
   const src = await storeImage(bytes,type);
   if(image.kind === 'poster') poster = src;
   else if(image.kind === 'avatar') saved.author.avatar = src;
   else if(image.kind === 'preview' && saved.preview) saved.preview.image = src;
   else saved.images.push({src,alt:image.alt});
  } catch { mediaComplete=false; /* Keep the last complete snapshot during refresh. */ }
 }
 // Videos have their own store and deadline: they can be far larger than images, and a
 // video too large to save leaves its poster frame, linked to the original.
 if(video) {
  let src: string | undefined;
  if(stores.video) try { src = await stores.video(video.url,video.sha256); }
  catch(error) { if(!(error instanceof DeliveryError) || error.retryable) mediaComplete=false; }
  else mediaComplete=false;
  if(src || poster) saved.video = {...(src ? {src} : {}),...(poster ? {poster} : {}),alt:video.alt,...(video.presentation ? {presentation:video.presentation} : {})};
  else mediaComplete=false;
 }
 if(!mediaComplete&&previous){const {quote:_old,...base}=previous;return {...base,...(saved.quote?{quote:saved.quote}:{})};}
 return saved;
}

/**
 * A public Bluesky or Mastodon post as it reads now, with its link card and the post it quotes, and none
 * of its media: nothing is saved. Undefined for other addresses, and for posts that are gone or restricted.
 */
export async function readSocialPost(url: string, fetcher: PublicFetcher = safePublicFetch, timeoutMs = 6000): Promise<SocialSnapshot | undefined> {
 try { return await snapshot(url,fetcher,AbortSignal.timeout(timeoutMs),{bytes:0},{}); } catch { return undefined; }
}

/** Enrich only at publication/backfill, never during reads or page rendering. */
export async function enrichSocialSnapshots(markdown: string, fetcher: PublicFetcher = safePublicFetch, options: { threadMetadataOnly?: boolean; refresh?: boolean; storeImage?: SocialImageStore; storeVideo?: SocialVideoStore; timeoutMs?: number; mastodonInstance?: string } = {}): Promise<string> {
 const match = markdown.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
 if(!match) return markdown;
 const doc = parseDocument(match[1]);
 if(doc.errors.length) return markdown;
 const data = doc.toJS({maxAliasCount:0});
 const urls = [...new Set(['like-of','repost-of','in-reply-to','inReplyTo','quotation-of'].flatMap(k=> Array.isArray(data[k]) ? data[k] : typeof data[k] === 'string' ? [data[k]] : []).filter((u): u is string=> typeof u === 'string'))];
 const before = socialSnapshots(data[key]);
 const after: SocialSnapshot[] = [];
 const signal = AbortSignal.timeout(options.timeoutMs ?? 6000);
 const budget = {bytes:0};
 const retain = (s: SocialSnapshot) => {
  after.push(s);
 };
 for(const url of urls.slice(0,8)) {
  const existing = before.find(s=>s.url===url);
  if (options.threadMetadataOnly && (!existing || existing.platform !== 'bluesky' || existing.thread)) { if (existing) retain(existing); continue; }
  if(existing && !options.refresh && !options.threadMetadataOnly) {retain(existing);continue;}
  let fresh: SocialSnapshot | undefined;let invalid=false;
  if(!signal.aborted) try {
   const source = Array.isArray(data['pesos-source']) ? data['pesos-source'][0] : undefined;
   const id = typeof source === 'string' ? source.match(/^mastodon:(?:like|repost):(\d+)$/)?.[1] : undefined;
   const mastodonSource = id && options.mastodonInstance ? {instance:publicUrl(options.mastodonInstance).origin,id} : undefined;
   fresh = await snapshot(url,fetcher,signal,budget,options.threadMetadataOnly ? {} : {image:options.storeImage,video:options.storeVideo},existing,mastodonSource); } catch(error) { invalid=error instanceof SocialSnapshotUnavailable; /* Temporary transport failures retain existing outer snapshots. */ }
  if(fresh) {
   if (options.threadMetadataOnly && existing) { const {thread:_old,...saved}=existing; after.push({...saved,...(fresh.thread ? {thread:fresh.thread} : {})}); }
   else after.push(fresh);
  }
  else if(existing&&(!invalid || options.threadMetadataOnly)) retain(existing);
 }
 if(JSON.stringify(before) === JSON.stringify(after) && (before.length || data[key] === undefined)) return markdown;
 if(after.length) doc.set(key,doc.createNode(after)); else doc.delete(key);
 formatSnapshotScalars(doc.get(key,true));
 const updated = `---\n${doc.toString({lineWidth:0,doubleQuotedAsJSON:true})}---\n${markdown.slice(match[0].length)}`;
 // Preserve room for content and future bookkeeping within the GitHub store's 1 MiB limit.
 return new TextEncoder().encode(updated).length <= 900_000 ? updated : markdown;
}
