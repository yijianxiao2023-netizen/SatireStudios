# Satire Studios

Make full songs from a sentence, right in your browser. A remix of [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5), running on [ACE-Step WebGPU](https://github.com/zeon-net/ACE-Step-1.5-WebGPU) by zeon-net. Not the official ACE-Step app.

- **Instant mode** writes an instrumental and performs it with recordings of real instruments (Electronic uses synths). Works on any computer.
- **AI mode** makes songs with vocals from your lyrics, or writes them for you, in many languages (say "in Japanese" in the description). Needs Chrome or Edge, a good graphics chip, and about 8 GB of free space for the model.

**Remix mode** changes a song you upload: new words for one part, a new style (both use the AI model), or quick effects that work anywhere. Only remix songs and voices you have permission to use.

No account, server or API key. Songs and the model are stored in your browser.

## Put it online

1. Upload everything in this folder to a GitHub repo.
2. In the repo, open **Settings > Pages**.
3. Under **Branch**, pick `main` and `/ (root)`, then **Save**.

`index.html` is the finished site, so there is nothing to install. Keep `lyrics-engine.js` next to it, since the lyric writer needs it.

## Change it

The code is in `src/`. After editing, rebuild `index.html` (needs Node.js 22.20 or newer):

```sh
npm install
npm run build
```

| File | What it does |
| --- | --- |
| `src/main.js` | Buttons, song library, player |
| `src/instant.js` | Instant mode's composer and players |
| `src/sounds.json` | The instrument recordings |
| `src/ai.js` | AI mode: model download, storage, errors |
| `src/player.js`, `src/mp3.js` | Playback and MP3 downloads |
| `src/lyrics.js`, `src/languages.js` | Lyric writer and language detection |
| `src/fx.js` | Quick remix effects |
| `src/style.css` | Colors and layout |

MIT licensed. See `THIRD_PARTY_NOTICES.txt` for credits.
