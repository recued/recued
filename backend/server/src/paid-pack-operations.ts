/** The operations of the packs Recued publishes whose vendor bills each call: the ones marked `spends_per_call`, by pack.
 *
 *  A pack's install saves which of its operations these are (`installed_pack.paid_operations`). This tells it of a pack
 *  installed before 2026-12-24, whose row does not say, and a server has the manifest of few of its packs.
 *  `scripts/pack-spends-per-call.test.ts` holds the packs to this list, both ways.
 *
 *  ⛔ An operation a pack renames or drops stays in the list, in the test's `GONE` too: a server may still have the version
 *  that had it, and a recipe that calls it would run by itself. */
export const PAID_PACK_OPERATIONS: ReadonlyMap<string, readonly string[]> = new Map(Object.entries({
  // hand-authored (scripts/json-migrations/metered-operations-spend-per-call.mjs)
  tavily: ['search.create', 'page.extract', 'site.map', 'site.crawl', 'research.create'],
  exa: ['web.search'],
  'wolfram-alpha': ['answer.short', 'answer.full'],
  perplexity: ['search.create', 'sonar.create', 'embedding.create'],
  anthropic: ['message.create'],
  groq: ['chat_completion.create', 'response.create', 'embedding.create'],
  mistral: ['chat_completion.create', 'embedding.create', 'moderation.create', 'classification.create'],
  openrouter: ['chat_completion.create'],
  togetherai: ['chat_completion.create', 'text_completion.create', 'embedding.create', 'rerank.create', 'image.generate'],
  cohere: ['rerank.create', 'embed.create', 'embed_job.create'],
  deepgram: ['transcription.create', 'text.analyze'],
  assemblyai: ['transcript.create'],
  elevenlabs: ['speech.create'],
  replicate: ['prediction.create', 'model.prediction.create', 'deployment.prediction.create'],
  firecrawl: ['web.search', 'page.scrape', 'url.map', 'crawl.create', 'batch_scrape.create', 'extract.create'],
  'brave-search': ['web.search', 'llm_context.search', 'news.search', 'image.search', 'video.search'],
  // generated (scripts/generate-openai-packs.mjs, SPENDS_PER_CALL)
  openai: ['response.create', 'embedding.create'],
  'openai-inference-responses': [
    'chat.create_chat_completion', 'completions.create_completion', 'images.create_image',
    'images.create_image_edit', 'untagged.compactconversation',
  ],
  'openai-data-retrieval': [
    'videos.create_video', 'videos.create_video_edit', 'videos.create_video_extend',
    'videos.create_video_remix', 'untagged.create_container',
    // Marked on users' billing evidence, not a price list: see the generator's note.
    'vector_stores.search_vector_store',
  ],
  'openai-training-batches': [
    'batch.create_batch', 'fine_tuning.create_fine_tuning_job', 'fine_tuning.resume_fine_tuning_job',
  ],
  // generated (scripts/generate-elasticsearch-packs.mjs, SPENDS_PER_CALL): every op that runs
  // the owner's configured inference endpoint, embeddings included (owner decision 2026-09-25)
  'elasticsearch-ai-inference': [
    'inference.inference_inference', 'inference.inference_inference_1',
    'inference.inference_embedding', 'inference.inference_sparse_embedding', 'inference.inference_text_embedding',
    'inference.inference_completion', 'inference.inference_stream_completion',
    'inference.inference_chat_completion_unified', 'inference.inference_rerank',
  ],
  // generated (scripts/generate-apollo-packs.mjs, from CREDIT_ROUTES)
  apollo: [
    'people.enrich', 'people.bulk_enrich', 'people.read', 'organization.enrich',
    'organization.bulk_enrich', 'organization.search', 'organization.read',
    'organization.job.search', 'news.search', 'conversation.read', 'conversation.export.create',
  ],
}));
