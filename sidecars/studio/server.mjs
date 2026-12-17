// server.mjs — sidecar entrypoint for HaGemi Crew
await import(new URL('../../spa-sidecar.mjs', import.meta.url).href);
