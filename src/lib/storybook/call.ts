import { CALL_CAPACITY, type CallClientMessage, type CallMember, type CallRole, type CallServerMessage } from '$lib/call';
import type { CallOptions } from '$lib/call.svelte';

/**
 * A stand-in for a table's room, for stories: it says who is on the call and passes the browsers'
 * offers between them, as `CursorRoom` does, with every "browser" on one page.
 */
export function callHub() {
	let count = 0;
	const lines = new Map<string, { role: CallRole; member?: CallMember; tell: (message: CallServerMessage) => void }>();
	const members = () => Object.fromEntries([...lines].filter(([, line]) => line.member).map(([id, line]) => [id, line.member!]));
	const others = (id: string, message: CallServerMessage) => { for (const [other, line] of lines) if (other !== id) queueMicrotask(() => line.tell(message)); };
	return {
		room(role: CallRole): CallOptions['room'] {
			return (handlers) => {
				const id = `story-${++count}`;
				lines.set(id, { role, tell: handlers.message });
				queueMicrotask(() => handlers.message({ type: 'call:sync', self: id, role, members: members() }));
				return {
					send(message: CallClientMessage) {
						const line = lines.get(id);
						if (!line) return;
						if (message.type === 'call:join') {
							if (Object.keys(members()).length >= CALL_CAPACITY) return void queueMicrotask(() => handlers.message({ type: 'call:full' }));
							line.member = { name: message.name, role, audio: message.audio, video: message.video };
							others(id, { type: 'call:member', id, member: line.member });
						} else if (message.type === 'call:state' && line.member) {
							line.member = { ...line.member, audio: message.audio, video: message.video };
							others(id, { type: 'call:member', id, member: line.member });
						} else if (message.type === 'call:leave' && line.member) {
							line.member = undefined;
							others(id, { type: 'call:left', id });
						} else if (message.type === 'call:end' && role === 'owner') {
							for (const other of lines.values()) other.member = undefined;
							for (const line of lines.values()) queueMicrotask(() => line.tell({ type: 'call:ended' }));
						} else if (message.type === 'call:remove' && role === 'owner') {
							const gone = lines.get(message.id);
							if (!gone || gone.role === 'owner') return;
							lines.delete(message.id);
							queueMicrotask(() => gone.tell({ type: 'call:removed' }));
							if (gone.member) others(message.id, { type: 'call:left', id: message.id });
						} else if (message.type === 'call:signal' && line.member) {
							const to = lines.get(message.to);
							if (to?.member) queueMicrotask(() => to.tell({ type: 'call:signal', from: id, signal: message.signal }));
						}
					},
					close() {
						const was = lines.get(id);
						lines.delete(id);
						if (was?.member) others(id, { type: 'call:left', id });
					}
				};
			};
		}
	};
}

/** A camera and microphone that aren't: a moving picture with a name on it, and a quiet tone. */
export function storyMedia(name: string, hue: number): NonNullable<CallOptions['media']> {
	return async ({ audio, video }) => {
		const stream = new MediaStream();
		if (video) {
			const canvas = document.createElement('canvas');
			canvas.width = 320;
			canvas.height = 240;
			const draw = canvas.getContext('2d')!;
			let frame = 0;
			const paint = () => {
				frame++;
				draw.fillStyle = `hsl(${hue} 45% 32%)`;
				draw.fillRect(0, 0, 320, 240);
				draw.fillStyle = `hsl(${hue} 60% 70%)`;
				draw.beginPath();
				draw.arc(160 + 60 * Math.sin(frame / 20), 110, 46, 0, Math.PI * 2);
				draw.fill();
				draw.font = '20px sans-serif';
				draw.textAlign = 'center';
				draw.fillText(name, 160, 210);
			};
			paint();
			const timer = setInterval(paint, 66);
			const track = canvas.captureStream(15).getVideoTracks()[0];
			track.addEventListener('ended', () => clearInterval(timer));
			const stop = track.stop.bind(track);
			track.stop = () => { clearInterval(timer); stop(); };
			stream.addTrack(track);
		}
		if (audio) {
			const context = new AudioContext();
			const tone = context.createOscillator(), quiet = context.createGain(), out = context.createMediaStreamDestination();
			quiet.gain.value = 0.0005;
			tone.connect(quiet).connect(out);
			tone.start();
			const track = out.stream.getAudioTracks()[0];
			const stop = track.stop.bind(track);
			track.stop = () => { stop(); void context.close(); };
			stream.addTrack(track);
		}
		return stream;
	};
}
