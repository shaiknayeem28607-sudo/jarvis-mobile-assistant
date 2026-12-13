const MODEL_ID = "Qwen3-0.6B-q4f16_1-MLC";
let engine;
let engineLoad;

export async function loadModel(onProgress) {
  if (!navigator.gpu) {
    throw new Error("This browser does not support WebGPU.");
  }
  if (!engineLoad) {
    engineLoad = (async () => {
      const { CreateMLCEngine } = await import("https://esm.run/@mlc-ai/web-llm");
      engine = await CreateMLCEngine(MODEL_ID, {
        initProgressCallback: onProgress,
      });
    })();
  }
  try {
    await engineLoad;
  } catch (error) {
    engineLoad = null;
    throw error;
  }
}

export async function complete(messages) {
  if (!engine) throw new Error("Load the on-device model before starting AI chat.");
  const result = await engine.chat.completions.create({
    messages,
    temperature: 0.65,
    max_tokens: 320,
  });
  const text = result.choices[0]?.message?.content?.trim();
  if (!text) throw new Error("The on-device model returned an empty response.");
  return text;
}
