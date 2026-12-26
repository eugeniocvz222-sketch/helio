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
| export_backup | - | string (JSON de favoritas, dedicatorias, estados de animo y playlists; los respaldos v1 sin `moods` se siguen aceptando) |
| import_backup | json | ImportSummary (`{ matchedTracks, importedPlaylists }`) |
| list_suggested_folders | - | string[] |
| set_track_moods | trackId, moods (lista completa; [] los borra) | () |
| get_album_images | trackId | string[] (rutas absolutas de jpg/jpeg/png/webp en la carpeta del audio) |
| get_waveform | trackId, bins? (16-128, por defecto 64) | number[] (valores 0.10-1.0) |
| save_waveform | trackId, peaks (16-128 valores) | () |
| search_lyrics | query (min. 2 caracteres) | LyricsSearchHit[] (`{ trackId, snippet }`, max. 40) |

### Campos de Track
`id, path, title, artist, album, trackNumber, discNumber, year, durationSecs, coverPath,
favorite, dedication`, y desde la v0.2:
- `format`: string \| null, extension en mayusculas (`"MP3"`, `"FLAC"`, `"M4A"`, `"WAV"`, `"OGG"`, `"OPUS"`, `"AAC"`).
- `bitrateKbps`, `sampleRateHz`, `bitDepth`, `channels`: number \| null (se leen aunque el archivo no tenga etiquetas).
- `moods`: string[] (orden alfabetico, sin distinguir mayusculas; `[]` si no tiene).

### Estados de animo (`set_track_moods`)
Se recorta cada uno, se ignoran los vacios y los repetidos (sin distinguir mayusculas).
Maximo 12 por pista y 30 caracteres cada uno; si se excede devuelve error y no cambia nada.

### Forma de onda (`get_waveform` / `save_waveform`)
- Se guarda en `tracks.waveform` (JSON compacto, 3 decimales). `get_waveform` usa la cache si
  tiene exactamente `bins` valores; si no, la calcula y la guarda.
- WAV PCM 8/16/24 bits: energia RMS real por tramo. Formatos comprimidos: estimacion rapida
  a partir de la variacion de los datos (sin decodificar).
- Archivo ilegible o muy pequeño: `0.35` en todos los tramos.
- Si el archivo cambia (tamaño o fecha) la cache se descarta en el siguiente escaneo.
- `save_waveform` recorta los valores a 0.0-1.0 (los no finitos pasan a 0).

### Busqueda en letras (`search_lyrics`)
Busca en los `.lrc`/`.txt` de las pistas presentes, sin distinguir mayusculas ni tildes
(`corazon` encuentra `Corazón`). Ignora marcas de tiempo y lineas de metadatos (`[ar:...]`).
Devuelve como maximo un resultado por pista: la primera linea que coincide.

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
