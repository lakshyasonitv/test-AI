// R3 research only: point the 'main' role at the lite deployment for this process. Prints nothing.
if (!process.env.AZURE_OPENAI_DEPLOYMENT_LITE) throw new Error("no lite deployment configured");
process.env.AZURE_OPENAI_DEPLOYMENT = process.env.AZURE_OPENAI_DEPLOYMENT_LITE;
process.env.AZURE_OPENAI_REASONING_EFFORT = "none";
