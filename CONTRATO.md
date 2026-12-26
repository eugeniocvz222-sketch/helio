# Reproductor: contrato entre Rust y React

App de escritorio Windows (Tauri 2). Reproduce archivos de audio locales, sin internet.
Los tipos exactos estan en `src/types.ts` (JSON en camelCase) y las llamadas en `src/api.ts`.

## Datos portatiles
Todo vive dentro de la carpeta de musica elegida, en `<musica>/.reproductor/`:
- `library.db` (SQLite, journal_mode DELETE, foreign_keys ON)
- `covers/` portadas extraidas, nombradas por hash del contenido

La BD guarda rutas RELATIVAS a la carpeta, con `/`. Asi se puede copiar la carpeta a otra
computadora, con otra letra de disco, y conservar playlists, favoritas y dedicatorias.
En la carpeta de configuracion de la app solo se guarda `config.json` con `{ "folder": "..." }`.

## Comandos
| Comando | Argumentos | Devuelve |
|---|---|---|
| get_library | - | Library |
| scan_folder | path | Library |
| set_favorite | trackId, favorite | () |
| set_dedication | trackId, text (null o vacio la borra) | () |
| list_playlists | - | Playlist[] |
| create_playlist | name | Playlist |
| rename_playlist | playlistId, name | () |
| delete_playlist | playlistId | () |
| set_playlist_tracks | playlistId, trackIds (lista completa, en orden) | () |
| get_lyrics | trackId | string \| null (.lrc/.txt junto al audio) |
| export_backup | - | string (JSON de favoritas, dedicatorias y playlists) |
| import_backup | json | ImportSummary (`{ matchedTracks, importedPlaylists }`) |
| list_suggested_folders | - | string[] |

## Eventos
- `scan-progress`: `{ current, total }` emitido durante `get_library` / `scan_folder`.

Los errores son strings en español para la persona usuaria.

## Reglas
- Formatos: mp3, m4a, aac, flac, wav, ogg, opus.
- Nunca se modifican, mueven ni borran archivos de musica.
- Re-escanear conserva id, favorita, dedicatoria y playlists de los archivos que siguen ahi.
  Si un archivo falta se marca como ausente y no se lista, pero sus datos se conservan por si vuelve.
- Un archivo ilegible no detiene el escaneo: titulo = nombre del archivo, duracion 0.
- Sin etiquetas: "Artista desconocido" / "Disco desconocido".
- Orden: artista, año, disco, numero de disco, numero de pista, titulo.
