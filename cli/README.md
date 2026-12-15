# pile

Sandpile from your terminal: everything you've saved, from Bluesky, Mastodon, Are.na, Raindrop,
Readwise and more, by API. Node 20 or newer; nothing else to install.

```sh
curl -fsSL https://pile.sandtable.place/pile.mjs -o ~/.local/bin/pile && chmod +x ~/.local/bin/pile
pile login            # opens your browser; you choose what it may see
pile items            # newest saves first
pile search "calm technology" --meaning
pile get itm_…        # one save whole, with text and highlights
pile export --format markdown   # everything, as a .zip of Markdown files
pile try https://example.com    # one link processed, no account needed
```

Output is a table on a terminal and JSON when piped or with `--json`, so it goes into `jq`:

```sh
pile items --source arena --limit 100 | jq -r '.data[].url'
```

`PILE_TOKEN` (a personal token from /account/developers) and `PILE_HOST` (for your own Sandpile)
work in place of `pile login`. The sign-in is kept in `~/.config/sandpile/config.json`, readable by
you only. `pile logout` revokes it.
