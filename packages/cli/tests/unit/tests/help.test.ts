import { createCliTestClient } from '../testClient';

describe('command help output', () => {
  const cliTestClient = createCliTestClient();

  beforeEach(() => {
    cliTestClient.reset();
  });

  test('list-actors --help prints command help and exits without HTTP calls', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(((
      code?: number
    ) => {
      throw new Error(`EXIT_${code ?? 0}`);
    }) as never);

    await expect(cliTestClient.call(['list-actors', '--help'])).rejects.toThrow(
      'EXIT_0'
    );

    const output = logSpy.mock.calls.flat().join('\n');

    expect(output).toContain('Usage: naturali-engine list-actors [flags]');
    expect(output).toContain('Returns all actors the caller has access to.');
    expect(output).toContain(
      'Module docs: https://naturali.ai/engine/docs/modules/actors'
    );
    // Flags are displayed kebab-case (the documented canonical convention),
    // matching the generated docs pages, not the underlying snake_case.
    expect(output).toContain('--project-id  <string>');
    expect(output).not.toContain('--project_id');
    expect(output).toContain('--limit  <integer>');

    expect(cliTestClient.fetchMock).toHaveBeenCalledTimes(0);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  test('root --help mentions command-specific help usage', async () => {
    const stdoutWriteSpy = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((() => {
        return true;
      }) as never);
    jest.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`EXIT_${code ?? 0}`);
    }) as never);

    await expect(cliTestClient.call(['--help'])).rejects.toThrow('EXIT_0');

    const output = stdoutWriteSpy.mock.calls.flat().join('');

    expect(output).toContain(
      'Tip: Run `naturali-engine <command> --help` to see command-specific flags and docs.'
    );
    expect(cliTestClient.fetchMock).toHaveBeenCalledTimes(0);
  });

  test('create-formation --help includes wrapper flags', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`EXIT_${code ?? 0}`);
    }) as never);

    await expect(
      cliTestClient.call(['create-formation', '--help'])
    ).rejects.toThrow('EXIT_0');

    const output = logSpy.mock.calls.flat().join('\n');

    expect(output).toContain('Usage: naturali-engine create-formation [flags]');
    expect(output).toContain(
      'Module docs: https://naturali.ai/engine/docs/modules/formations'
    );
    // project_id is optional: it defaults to the project bound to a
    // project-scoped API key. Displayed kebab-case.
    expect(output).toContain('--project-id  <string>');
    expect(output).not.toContain('--project-id  <string> [required]');
    expect(output).not.toContain('--project_id');
    expect(output).toContain('--name  <string> [required]');
    expect(output).toContain('--template-path  <string>');
    expect(output).toContain('--parameter  <string>');
    expect(output).toContain('--env-file  <string>');

    expect(cliTestClient.fetchMock).toHaveBeenCalledTimes(0);
  });
});
