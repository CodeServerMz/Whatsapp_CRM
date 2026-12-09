import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import {
  agentKnowledgeBases,
  agents,
  db,
  knowledgeBases,
  refreshTokens,
  tenants,
  users,
} from "@codezap/database";
import {
  DEFAULT_AGENT_PROMPT,
  loginSchema,
  registerTenantSchema,
  type JwtPayload,
} from "@codezap/shared";
import { env } from "../env.js";
import { AppError } from "../lib/errors.js";
import { hashPassword, verifyPassword } from "../lib/passwords.js";
import { recordAudit } from "../lib/audit.js";

const REFRESH_COOKIE = "codezap_refresh";

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export default async function authRoutes(app: FastifyInstance) {
  app.post(
    "/register",
    { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } },
    async (request, reply) => {
    const input = registerTenantSchema.parse(request.body);

    const [existingTenant] = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, input.slug))
      .limit(1);
    if (existingTenant) throw new AppError("Já existe uma empresa com este slug", 409);

    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, input.email))
      .limit(1);
    if (existingUser) throw new AppError("Já existe um utilizador com este email", 409);

    const passwordHash = await hashPassword(input.password);

    const result = await db.transaction(async (tx) => {
      const [tenant] = await tx
        .insert(tenants)
        .values({
          name: input.companyName,
          slug: input.slug,
          settings: { defaultMode: "approve", timezone: "Africa/Maputo" },
        })
        .returning();

      const [owner] = await tx
        .insert(users)
        .values({
          tenantId: tenant.id,
          name: input.name,
          email: input.email,
          passwordHash,
          role: "owner",
        })
        .returning();

      const [agent] = await tx
        .insert(agents)
        .values({
          tenantId: tenant.id,
          name: `Assistente ${input.companyName}`,
          description: "Agente criado automaticamente no registo.",
          systemPrompt: DEFAULT_AGENT_PROMPT.replace("{{empresa}}", input.companyName),
          mode: "approve",
          isDefault: true,
          status: "active",
        })
        .returning();

      const [base] = await tx
        .insert(knowledgeBases)
        .values({
          tenantId: tenant.id,
          name: "Base de Conhecimento",
          description: "Adicione aqui as informações da empresa.",
        })
        .returning();

      await tx.insert(agentKnowledgeBases).values({
        agentId: agent.id,
        knowledgeBaseId: base.id,
      });

      return { tenant, owner };
    });

    const tokens = await issueTokens(app, result.owner, result.tenant.id);
    setRefreshCookie(reply, tokens.refreshToken);

    await recordAudit(request, {
      tenantId: result.tenant.id,
      userId: result.owner.id,
      action: "auth.register",
      entity: "tenant",
      entityId: result.tenant.id,
    });

    return reply.code(201).send({
      accessToken: tokens.accessToken,
      user: {
        id: result.owner.id,
        tenantId: result.tenant.id,
        name: result.owner.name,
        email: result.owner.email,
        role: result.owner.role,
        tenantName: result.tenant.name,
        tenantSlug: result.tenant.slug,
      },
    });
    },
  );

  app.post(
    "/login",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
    const input = loginSchema.parse(request.body);

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, input.email))
      .limit(1);

    if (!user || user.status !== "active") {
      throw new AppError("Email ou password inválidos", 401);
    }

    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) throw new AppError("Email ou password inválidos", 401);

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, user.tenantId))
      .limit(1);

    if (!tenant || tenant.status !== "active") {
      throw new AppError("Empresa inactiva", 403);
    }

    await db
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, user.id));

    const tokens = await issueTokens(app, user, tenant.id);
    setRefreshCookie(reply, tokens.refreshToken);

    await recordAudit(request, {
      tenantId: tenant.id,
      userId: user.id,
      action: "auth.login",
      entity: "user",
      entityId: user.id,
    });

    return reply.send({
      accessToken: tokens.accessToken,
      user: {
        id: user.id,
        tenantId: tenant.id,
        name: user.name,
        email: user.email,
        role: user.role,
        tenantName: tenant.name,
        tenantSlug: tenant.slug,
      },
    });
    },
  );

  app.post(
    "/refresh",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
    const token = request.cookies[REFRESH_COOKIE];
    if (!token) throw new AppError("Sessão expirada", 401);

    let payload: JwtPayload;
    try {
      payload = app.jwt.verify<JwtPayload>(token);
    } catch {
      throw new AppError("Sessão expirada", 401);
    }

    if (payload.type !== "refresh") throw new AppError("Token inválido", 401);

    const tokenHash = sha256(token);
    const [stored] = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1);

    // Token desconhecido (nunca existiu ou já foi limpo pela retenção).
    if (!stored) throw new AppError("Sessão expirada", 401);

    // Reutilização de um token já rodado/revogado: sinal clássico de roubo de
    // sessão. Revogamos todas as sessões ativas do utilizador para conter o
    // dano, em vez de apenas recusar este pedido.
    if (stored.revokedAt) {
      await db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(refreshTokens.userId, stored.userId),
            isNull(refreshTokens.revokedAt),
          ),
        );
      request.log.warn(
        { userId: stored.userId },
        "Refresh token reutilizado; todas as sessões do utilizador foram revogadas",
      );
      throw new AppError("Sessão inválida", 401);
    }

    if (stored.expiresAt.getTime() < Date.now()) {
      await db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.id, stored.id));
      throw new AppError("Sessão expirada", 401);
    }

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);
    if (!user || user.status !== "active" || user.id !== stored.userId) {
      throw new AppError("Sessão inválida", 401);
    }

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, user.tenantId))
      .limit(1);

    // Rotação atómica: só o primeiro pedido concorrente consome o token; os
    // restantes recebem 401 em vez de criarem sessões duplicadas.
    const [rotated] = await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(refreshTokens.id, stored.id), isNull(refreshTokens.revokedAt)),
      )
      .returning({ id: refreshTokens.id });

    if (!rotated) throw new AppError("Sessão expirada", 401);

    const tokens = await issueTokens(app, user, user.tenantId);
    setRefreshCookie(reply, tokens.refreshToken);

    return reply.send({
      accessToken: tokens.accessToken,
      user: {
        id: user.id,
        tenantId: user.tenantId,
        name: user.name,
        email: user.email,
        role: user.role,
        tenantName: tenant?.name ?? "",
        tenantSlug: tenant?.slug ?? "",
      },
    });
    },
  );

  app.post("/logout", async (request, reply) => {
    const token = request.cookies[REFRESH_COOKIE];
    if (token) {
      await db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.tokenHash, sha256(token)));
    }
    reply.clearCookie(REFRESH_COOKIE, { path: "/" });
    return reply.send({ ok: true });
  });

  app.get("/me", { preHandler: [app.authenticate] }, async (request) => {
    const auth = request.authUser!;
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, auth.sub))
      .limit(1);
    if (!user) throw new AppError("Utilizador não encontrado", 404);

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, user.tenantId))
      .limit(1);

    return {
      user: {
        id: user.id,
        tenantId: user.tenantId,
        name: user.name,
        email: user.email,
        role: user.role,
        tenantName: tenant?.name ?? "",
        tenantSlug: tenant?.slug ?? "",
      },
      tenant: tenant
        ? {
            id: tenant.id,
            name: tenant.name,
            slug: tenant.slug,
            plan: tenant.plan,
            settings: tenant.settings,
          }
        : null,
    };
  });
}

async function issueTokens(
  app: FastifyInstance,
  user: { id: string; tenantId: string; role: string },
  tenantId: string,
) {
  const accessToken = app.jwt.sign(
    { sub: user.id, tenantId, role: user.role, type: "access" },
    { expiresIn: env.jwtAccessTtl },
  );

  const refreshToken = app.jwt.sign(
    { sub: user.id, tenantId, role: user.role, type: "refresh" },
    { expiresIn: env.jwtRefreshTtl },
  );

  const expiresAt = new Date(Date.now() + ttlToMs(env.jwtRefreshTtl));

  await db.insert(refreshTokens).values({
    userId: user.id,
    tokenHash: sha256(refreshToken),
    expiresAt,
  });

  return { accessToken, refreshToken };
}

function ttlToMs(ttl: string): number {
  const match = ttl.match(/^(\d+)([smhd])$/);
  if (!match) return 30 * 24 * 60 * 60 * 1000;
  const value = Number(match[1]);
  const unit = match[2];
  const factors: Record<string, number> = {
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };
  return value * (factors[unit] ?? 86_400_000);
}

function setRefreshCookie(reply: FastifyReply, token: string) {
  reply.setCookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.nodeEnv === "production",
    path: "/",
    maxAge: Math.floor(ttlToMs(env.jwtRefreshTtl) / 1000),
  });
}
