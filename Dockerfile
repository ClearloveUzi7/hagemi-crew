# Node >= 22.5 includes built-in node:sqlite and import.meta.dirname.
# Note: When agy-agency-agents upstream is absent inside the container, the 8 so_agency_* tools
# gracefully degrade to unavailable (startup and the remaining tools are unaffected).
FROM node:22-slim

WORKDIR /app
COPY . .

ENV NODE_ENV=production
CMD ["node", "mcp-server.mjs"]
