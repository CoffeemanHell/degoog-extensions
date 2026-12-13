# degoog-extensions

A [degoog](https://degoog-org.github.io/docs/index.html) Store repository.

| Extension | What it does |
| --- | --- |
| [EmuCompat](plugins/emu-compat/README.md) | Cards for PS2 / PS3 / PS4 title IDs and PC games, and the `!game` name search |
| [Open Library](plugins/openlibrary/README.md) | Book cards for ISBNs and queries like `1984 book`, and the `!book` search |

`plugins/tmdb-slot` is a local working copy of the official TMDb extension (by fccview). It is not listed in the Store: it shares the official slot id `tmdb`.

## Install

In degoog open Settings, then Store, then Add, and paste this repository's clone URL.
`package.json` lists what the Store shows; bump an extension's `version` there when users should update.

## Develop

```bash
npm test             # all plugins, fake fetch, no network
npm run test:live    # Open Library, calls the real APIs
npm run deploy -- openlibrary   # copy to the server and restart degoog
```

No dependencies.

## Credits

Substantially inspired by [EthanC/degoog-extensions](https://github.com/EthanC/degoog-extensions) (AGPL-3.0).

## License

[AGPL-3.0](LICENSE)
