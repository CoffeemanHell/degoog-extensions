# degoog-extensions

A [degoog](https://degoog-org.github.io/docs/index.html) Store repository.

| Extension | What it does |
| --- | --- |
| [EmuCompat](plugins/emu-compat/README.md) | Cards for PS2 / PS3 / PS4 title IDs and PC games, and the `!game` name search |
| [Media](plugins/media/README.md) | Movie and TV cards from TMDB with the source novel as a tab (linked through Wikidata), book cards for ISBNs and queries like `1984 book`, and the `!book` search |

Media replaces the former Open Library extension and the local TMDb copy (forked from fccview's official extension).

## Install

In degoog open Settings, then Store, then Add, and paste this repository's clone URL.
`package.json` lists what the Store shows; bump an extension's `version` there when users should update.

## Develop

```bash
bun run test         # all plugins, fake fetch, no network
bun run test:live    # books, calls the real APIs
bun run deploy -- media   # copy to the server and restart degoog
```

No dependencies.

## Credits

Substantially inspired by [EthanC/degoog-extensions](https://github.com/EthanC/degoog-extensions) (AGPL-3.0).

## License

[AGPL-3.0](LICENSE)
