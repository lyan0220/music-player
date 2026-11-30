import { appRoot } from "@prisma/composer";
import { variable } from "@prisma/composer-prisma-cloud";
import web from "./service.mjs";

export default appRoot("music-player", ({ provision }) => {
  const adminPassword = provision(variable.secret({ name: "ADMIN_PASSWORD" })); // Protects the music deletion API.
  provision(web, { input: { adminPassword } });
});
