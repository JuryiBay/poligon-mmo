FROM node:22-slim
WORKDIR /app
RUN npm i -g pnpm@11.2.2
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm -r build
ENV NODE_ENV=production
EXPOSE 8790
CMD ["node", "apps/server/dist/index.js"]
