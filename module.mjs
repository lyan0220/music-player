import { appRoot } from "@prisma/composer";
import { bucket, variable } from "@prisma/composer-prisma-cloud";
import web from "./service.mjs";

export default appRoot("music-player", ({ provision }) => {
  const adminPassword = provision(variable.secret({ name: "ADMIN_PASSWORD" })); // Protects the music deletion API.
  const music = provision(bucket({ name: "music-files" }));
  provision(web, { input: { adminPassword }, deps: { music } });
});
