import fp from "fastify-plugin";
import jwt from "@fastify/jwt";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { JwtPayload, UserRole } from "@codezap/shared";
import { env } from "../env.js";

declare module "fastify" {
  interface FastifyRequest {
    authUser?: JwtPayload;
  }
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireRole: (
      ...roles: UserRole[]
    ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: JwtPayload;
    user: JwtPayload;
  }
}

export default fp(async (app) => {
  await app.register(jwt, {
    secret: env.jwtSecret,
    sign: { expiresIn: env.jwtAccessTtl },
  });

  app.decorate("authenticate", async (request, reply) => {
    try {
      await request.jwtVerify();
      if (request.user.type !== "access") {
        return reply.code(401).send({ error: "Token inválido" });
      }
      request.authUser = request.user;
    } catch {
      return reply.code(401).send({ error: "Não autenticado" });
    }
  });

  app.decorate("requireRole", (...roles: UserRole[]) => {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      if (!request.authUser) {
        return reply.code(401).send({ error: "Não autenticado" });
      }
      if (!roles.includes(request.authUser.role as UserRole)) {
        return reply.code(403).send({ error: "Sem permissão" });
      }
    };
  });
});
