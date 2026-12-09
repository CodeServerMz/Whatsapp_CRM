import bcrypt from "bcryptjs";
import { and, eq } from "drizzle-orm";
import { db, closeDb } from "./client.js";
import {
  agents,
  agentKnowledgeBases,
  faqs,
  knowledgeBases,
  knowledgeDocuments,
  playbooks,
  tenants,
  users,
} from "./schema.js";
import { DEFAULT_AGENT_PROMPT } from "@codezap/shared";

async function main() {
  console.log("→ A criar dados de demonstração...");

  const [tenant] = await db
    .insert(tenants)
    .values({
      name: "CodeZap Demo",
      slug: "demo",
      plan: "free",
      settings: { timezone: "Africa/Maputo", defaultMode: "approve" },
    })
    .onConflictDoNothing({ target: tenants.slug })
    .returning();

  const tenantRow =
    tenant ?? (await db.select().from(tenants).where(eq(tenants.slug, "demo")))[0];

  if (!tenantRow) throw new Error("Não foi possível criar o tenant demo");

  const adminPassword = await bcrypt.hash("admin123", 10);
  const agentPassword = await bcrypt.hash("agent123", 10);

  await db
    .insert(users)
    .values([
      {
        tenantId: tenantRow.id,
        name: "Administrador",
        email: "admin@codezap.local",
        passwordHash: adminPassword,
        role: "owner",
      },
      {
        tenantId: tenantRow.id,
        name: "Agente de Atendimento",
        email: "agente@codezap.local",
        passwordHash: agentPassword,
        role: "agent",
      },
    ])
    .onConflictDoNothing({ target: users.email });

  const existingAgents = await db
    .select()
    .from(agents)
    .where(eq(agents.tenantId, tenantRow.id));

  let agent = existingAgents[0];

  if (!agent) {
    [agent] = await db
      .insert(agents)
      .values({
        tenantId: tenantRow.id,
        name: "Assistente CodeZap",
        description: "Agente padrão de atendimento ao cliente.",
        model: process.env.OLLAMA_CHAT_MODEL ?? "qwen2.5:1.5b-instruct",
        systemPrompt: DEFAULT_AGENT_PROMPT,
        persona: {
          tone: "simpático, claro e profissional",
          language: "pt-MZ",
          greeting: "Olá! 👋 Sou o assistente da CodeZap. Como posso ajudar?",
          signature: "Equipa CodeZap",
          restrictions: "Não partilhar dados internos nem inventar informações.",
        },
        mode: "approve",
        status: "active",
        isDefault: true,
        handoffRules:
          "Encaminhar para humano quando o cliente pedir, estiver insatisfeito ou a confiança for inferior a 0.5.",
      })
      .returning();
  }

  // Procura a base demo pelo nome: um tenant pode já ter outras bases (por
  // exemplo, "Aprendido do Histórico") e não queremos escrever a documentação
  // da demo na base errada.
  const [existingDemoBase] = await db
    .select()
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.tenantId, tenantRow.id),
        eq(knowledgeBases.name, "Base de Conhecimento Demo"),
      ),
    )
    .limit(1);

  let base = existingDemoBase;

  if (!base) {
    [base] = await db
      .insert(knowledgeBases)
      .values({
        tenantId: tenantRow.id,
        name: "Base de Conhecimento Demo",
        description: "Perguntas frequentes e informações da empresa.",
      })
      .returning();
  }

  const docs = await db
    .select()
    .from(knowledgeDocuments)
    .where(eq(knowledgeDocuments.knowledgeBaseId, base.id));

  if (docs.length === 0) {
    await db.insert(knowledgeDocuments).values({
      tenantId: tenantRow.id,
      knowledgeBaseId: base.id,
      title: "Sobre a CodeZap",
      sourceType: "text",
      status: "processing",
      content: `A CodeZap é uma empresa de tecnologia que desenvolve soluções de atendimento e automação para WhatsApp.

Horário de atendimento: segunda a sexta, das 08h00 às 17h00 (Africa/Maputo).
Suporte urgente: disponível 24/7 pelo email suporte@codezap.local.
Planos: Essencial (1 número WhatsApp), Profissional (3 números) e Empresa (números ilimitados).
Pagamentos: transferência bancária, M-Pesa e cartão.
Instalação: o serviço é configurado em até 48 horas úteis após a confirmação do pagamento.`,
    });
  }

  if (agent && base) {
    const existingLinks = await db
      .select()
      .from(agentKnowledgeBases)
      .where(eq(agentKnowledgeBases.agentId, agent.id));

    if (existingLinks.length === 0) {
      await db.insert(agentKnowledgeBases).values({
        agentId: agent.id,
        knowledgeBaseId: base.id,
      });
    }
  }

  const existingFaqs = await db
    .select()
    .from(faqs)
    .where(eq(faqs.tenantId, tenantRow.id));

  if (existingFaqs.length === 0) {
    await db.insert(faqs).values([
      {
        tenantId: tenantRow.id,
        knowledgeBaseId: base.id,
        agentId: agent?.id,
        question: "Qual é o horário de atendimento?",
        answer:
          "Atendemos de segunda a sexta, das 08h00 às 17h00. Para urgências, envie email para suporte@codezap.local.",
      },
      {
        tenantId: tenantRow.id,
        knowledgeBaseId: base.id,
        agentId: agent?.id,
        question: "Quais são os planos disponíveis?",
        answer:
          "Temos três planos: Essencial (1 número), Profissional (3 números) e Empresa (números ilimitados). Posso pedir a um colega para enviar os preços atualizados.",
      },
      {
        tenantId: tenantRow.id,
        knowledgeBaseId: base.id,
        agentId: agent?.id,
        question: "Quanto tempo demora a instalação?",
        answer:
          "A configuração é feita em até 48 horas úteis após a confirmação do pagamento.",
      },
    ]);
  }

  const existingPlaybooks = await db
    .select()
    .from(playbooks)
    .where(eq(playbooks.tenantId, tenantRow.id));

  if (existingPlaybooks.length === 0) {
    await db.insert(playbooks).values({
      tenantId: tenantRow.id,
      name: "Qualificação de Lead",
      description: "Recolhe nome, empresa e objetivo antes de encaminhar.",
      status: "active",
      triggerType: "keyword",
      triggerValue: "preço,preco,orçamento,orcamento,plano",
      definition: {
        steps: [
          {
            id: "step-1",
            type: "question",
            prompt: "Para ajudar melhor, qual é o seu nome?",
            field: "name",
            options: [],
          },
          {
            id: "step-2",
            type: "question",
            prompt: "Qual é o nome da sua empresa?",
            field: "company",
            options: [],
          },
          {
            id: "step-3",
            type: "question",
            prompt: "Quantos números de WhatsApp precisa conectar?",
            field: "numbers",
            options: ["1", "2 a 3", "Mais de 3"],
          },
          {
            id: "step-4",
            type: "handoff",
            prompt: "Obrigado! Vou encaminhar para um especialista.",
            options: [],
          },
        ],
      },
    });
  }

  console.log("✓ Seed concluído");
  console.log("  Login: admin@codezap.local / admin123");
  console.log("  Login: agente@codezap.local / agent123");
  await closeDb();
}

main().catch(async (error) => {
  console.error("✗ Falha no seed:", error);
  await closeDb();
  process.exit(1);
});
