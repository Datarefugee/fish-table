# Builds the game (type check and RTP check included: a failing sim fails the
# deploy), then runs the API, which also serves the game.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
# pg_dump for the daily backup. It can dump older servers but not newer ones, so
# this must be at least the database's major version.
RUN apk add --no-cache postgresql18-client
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/ ./
# The rules the server shares with the game.
COPY src/bet-steps.json src/multipliers.json src/hp.json src/calibration.json src/daily.json src/cosmetics.json ../src/
COPY --from=build /app/dist ../dist
ENV NODE_ENV=production HOST=0.0.0.0
USER node
CMD ["node", "index.js"]
