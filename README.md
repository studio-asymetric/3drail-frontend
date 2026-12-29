# Railatlas

Live positions, delays, and station-by-station journeys for trains on the Slovak network, drawn on a 3D map.

The curved rail lines are OpenStreetMap railway geometry (ODbL). The muted basemap is a Railatlas MapLibre style on OpenFreeMap (OSM / OpenMapTiles) plus public Mapzen terrain tiles — not SBB/geOps Trafimage.

Train positions and the journey list come from the public `gtall` and `TrainDetail` calls that mapa.zsr.sk already makes in the browser. That feed is not open data and is not relicensed here.

## License

The website source is under the MIT License. See `LICENSE`.

The bundled Geist typeface stays under the SIL Open Font License 1.1, with reserved font name “Geist”. The full text is in `src/fonts/OFL.txt`.

Railway geometry is © OpenStreetMap contributors, available under the Open Database License. The geographic basemap is © OpenFreeMap © OpenMapTiles © OpenStreetMap contributors, with terrain from AWS/Mapzen tiles.

## Develop

```bash
npm install
npm run proxy
npm run dev
```

The dev server forwards `/proxy` to the Node proxy on port 3001. That proxy replaces the old PHP script and keeps the same responses: `gtall`, OSM tiles, and the station list (`mode=detail`).

## Deploy on Coolify

Build pack: **Dockerfile** at the repository root. Port **80**.

If the Coolify resource is a **Docker Compose** app instead, use the repo `docker-compose.yml`. It is a **single** `website` service built from the root `Dockerfile` (static app + `/proxy` in one container, port 80). Attach the domain only to that service. A previous two-container nginx/proxy stack left `/proxy` returning HTML.

Mount a persistent volume at `/data` so the train cache and the railway-vector cache survive a rebuild.

| Variable | Value in the image |
| --- | --- |
| `PROXY_PORT` | `80` |
| `STATIC_ROOT` | `/app/dist` |
| `OSM_CACHE_DIR` | `/data/osm-cache` |
| `PROXY_CACHE_FILE` | `/data/cache.json` |
| `PROXY_LOG_FILE` | `/data/proxy.log` |
| `DELAY_HISTORY_DIR` | `/data/delay-history` (next to the train cache) |
| `DELAY_HISTORY_DAYS` | `400` (older days are deleted) |
| `DELAY_SAMPLE_MINUTES` | `5` (fetch the train list for the history when nobody else has; `0` turns it off) |
| `CH_DATA_DIR` | `/data/region/ch` (two weeks of Swiss trains, about 50 MB) |
| `CH_RT_KEY` | none (free key of opentransportdata.swiss for the delays of Swiss trains; without it they go by the timetable) |
| `CH_MAX_RSS_MB` | `500` (the Swiss map's own process is stopped above this) |
| `MAPTILER_KEY` | MapTiler Cloud key for rail-vector extraction (not required for the basemap) |

Set `MAPTILER_KEY` in Coolify so railway geometry can be built from MapTiler extracts. The basemap itself uses OpenFreeMap and does not need that key. After the first visit the tiles are kept on disk.

Check:

- `/` loads the map
- `/proxy` returns JSON with `"source": "proxy"`
- `/proxy?mode=detail&train=241` returns a `stops` array

Point the Coolify domain at this application as **`mojvlak.sk`** (no www) and attach **`www.mojvlak.sk`** and the old **`railatlas.eu`** / **`www.railatlas.eu`** to the same service: the app 301s `www` to the apex host and everything on the old domain to `https://mojvlak.sk`. Force HTTPS in Coolify. `VITE_SITE_URL` (build variable, default `https://mojvlak.sk`) sets the canonical link, sitemap and social cards.

After deploy, submit `https://mojvlak.sk/sitemap.xml` in Search Console (and use its change-of-address tool from the old railatlas.eu property). `/index.html`, `http://`, and `www` 301 to `https://mojvlak.sk/`.
