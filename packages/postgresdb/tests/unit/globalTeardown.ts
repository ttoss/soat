const globalTeardown = async () => {
  await globalThis.naturaliEnginePostgresdbTestContainer?.stop();
  globalThis.naturaliEnginePostgresdbTestContainer = undefined;
};

export default globalTeardown;
