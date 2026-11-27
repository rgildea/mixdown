# #246 Project page around one player: mockups

Control room mockups for #246, both themes, desktop and phone. `mock.html` renders every frame, including option B
(comments right under the player, the sheet after), which wasn't chosen. RG picked A on 2026-11-26 in the project thread
and approved it on the issue.

Decided:
- **A** (`a-album-*`): the studio's project page works like the client's review page. The selected track's heading, the
  one player, the **track sheet beneath it** (TRK, title, version, status, comments, then **Upload vN** and a **⋯ menu**
  on every row), then that track's comments, the latest review, sharing and delete. The first track with a mix is
  selected by default; another title selects that track (`?song=<id>`).
- **Row actions** (`a-row-menu-*`): Upload vN on the row; the ⋯ menu holds Upload, Delete track, and later Versions…
  (hide and reorder versions, #247, #248).
- **Older version** (`a-older-*`): the version picker, Make vN current and Match loudness stay in the player.
- **Single** (`a-single-*`): no sheet; Upload and ⋯ sit in the player's top row.
- **No mix yet** (`a-nomix-*`): a dashed card with Upload mix (secondary: Add track stays the one primary).
- **Phone** (`a-phone-*`): the sheet keeps TRK and title (version and status move under the title); Upload is in ⋯.
- The song page goes away: `/songs/{id}` redirects to the track on its project page, keeping `?v` and `?t`.
