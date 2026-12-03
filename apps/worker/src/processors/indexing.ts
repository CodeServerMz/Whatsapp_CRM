import {
  indexDocument,
  indexFaq,
  indexLearningExample,
} from "@codezap/ai";

export async function processIndexDocument(job: {
  documentId: string;
}): Promise<void> {
  const count = await indexDocument(job.documentId);
  console.log(`[index] Documento ${job.documentId}: ${count} chunks`);
}

export async function processIndexFaq(job: { faqId: string }): Promise<void> {
  await indexFaq(job.faqId);
  console.log(`[index] FAQ ${job.faqId} indexada`);
}

export async function processIndexExample(job: {
  exampleId: string;
}): Promise<void> {
  await indexLearningExample(job.exampleId);
  console.log(`[index] Exemplo ${job.exampleId} indexado`);
}
