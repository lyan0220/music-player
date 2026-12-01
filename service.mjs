import node from "@prisma/composer/node";
import { bucket, compute } from "@prisma/composer-prisma-cloud";
import { secretString } from "@prisma/composer/arktype";
import { type } from "arktype";

export default compute({
  name: "web",
  deps: { music: bucket() },
  input: type({ adminPassword: secretString() }),
  build: node({
    module: import.meta.url,
    dir: "dist",
    entry: "app.js",
    dependencies: "external",
  }),
});
