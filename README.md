# gitdeck

A local Git panel that runs in your browser. Built for terminal-first workflows (for
example running coding agents in [cmux](https://cmux.com)), where you still want the
branch switching, change review and committing you are used to from an IDE, right next
to the terminal.

No dependencies: just Node (>= 18) and git.

## Install

Clone it anywhere you like, then add an alias that points to it:

```bash
git clone https://github.com/developerdii/gitdeck.git
cd gitdeck
echo "alias gitdeck=\"node '$(pwd)/server.js'\"" >> ~/.zshrc && source ~/.zshrc
```

Using bash? Replace `~/.zshrc` with `~/.bashrc`.

To update, run `git pull` in the `gitdeck` folder. Refresh the browser afterwards, and restart
`gitdeck` if `server.js` changed.

## Usage

```bash
cd any-repo
gitdeck                 # http://127.0.0.1:4777 (URL is copied to the clipboard on macOS)
gitdeck -p 5000         # different port
gitdeck ../other-repo
```

Open the URL in any browser, or in a cmux browser split (⌘⇧L). Running `gitdeck` again
in the same repo just prints the URL of the instance that is already running.

## Features

- **Commit:** Changes / Unversioned Files / Merge Conflicts groups, check the files you
  want to commit, Amend, Commit and Push, Rollback, add files or folders to `.gitignore`
- **Project:** file tree with change colors, edit and save files (⌘S)
- **Stash:** create, list, view diffs, pop / apply / drop
- **Branch popup (⌘B):** search, checkout (with smart checkout when local changes are in
  the way), new branch, merge, rebase, rename, delete
- **Git Log:** branch filter, message and author search, per-commit file diffs, file history
- **Diff viewer:** Monaco (the VS Code editor), side-by-side or unified, F7 / ⇧F7 to jump
  between changes, the working copy side is editable
- **Modal or inline diffs:** diffs open in a large modal that covers the window (better on
  narrow screens), or inside the panel when the **Inline** checkbox in the diff header is on. ⌥↑ / ⌥↓ jump to the
  previous / next file, Esc closes the modal. Narrow windows default to Modal.
- Pull / Push (⌥-click for force-with-lease) / Fetch with ahead/behind counters
- Live refresh: changes made from the terminal or by an agent show up automatically

## Project layout

```
server.js         Node: HTTP server, /api/* endpoints, git commands, live refresh (SSE)
public/
  index.html      UI skeleton
  app.js          UI logic (vanilla JS, no build step)
  style.css       Dark theme
```

## Development

- Changes under `public/` only need a browser refresh.
- For `server.js` changes, restart the server, or run `npm run dev` to restart it
  automatically.
- The diff editor (Monaco) is loaded from the jsdelivr CDN.

## Security

The server only listens on `127.0.0.1`. The `Host` header is checked and every POST
request requires an `X-Gitdeck` header, so other websites cannot call the local API.

## License

MIT
