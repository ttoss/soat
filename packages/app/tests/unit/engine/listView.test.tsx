import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, test } from 'vitest';

import { ListView } from '@/engine/listView';
import { parseModules } from '@/engine/specUtils';
import type { ModuleInfo } from '@/engine/types';

import { testSpec } from '../fixtures/spec';
import { server } from '../msw/server';
import { NavProbe, renderWithAuth } from '../testUtils';

const agentsModule = (): ModuleInfo => {
  const m = parseModules(testSpec).find((x) => {
    return x.tag === 'Agents';
  });
  if (!m) throw new Error('Agents module missing');
  return m;
};

const allModules = (): ModuleInfo[] => {
  return parseModules(testSpec);
};

const renderList = (
  modules?: ModuleInfo[],
  pathParams: Record<string, string> = {}
) => {
  return renderWithAuth(
    <>
      <ListView
        module={agentsModule()}
        spec={testSpec}
        pathParams={pathParams}
        modules={modules}
      />
      <NavProbe />
    </>
  );
};

describe('ListView', () => {
  test('renders a row per item with derived, humanized columns', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([
          { id: 'agt_1', name: 'Alpha', model: 'gpt-4o' },
          { id: 'agt_2', name: 'Beta', model: 'gpt-4o-mini' },
        ]);
      })
    );
    renderList();

    expect(await screen.findByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Name' })
    ).toBeInTheDocument();
    // id is shown, as a link to the item's detail
    expect(
      screen.getByRole('columnheader', { name: 'Id' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'agt_1' })).toBeInTheDocument();
  });

  test('clicking an item id navigates to its detail view', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([{ id: 'agt_1', name: 'Alpha' }]);
      })
    );
    renderList();

    await screen.findByText('Alpha');
    await userEvent.click(screen.getByRole('button', { name: 'agt_1' }));

    const probe = screen.getByTestId('nav-probe');
    expect(probe).toHaveTextContent('"mode":"detail"');
    expect(probe).toHaveTextContent('"agent_id":"agt_1"');
  });

  test('shows an empty state when there are no items', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([]);
      })
    );
    renderList();
    expect(await screen.findByText('No items found.')).toBeInTheDocument();
  });

  test('surfaces an error message when the request fails', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json({ error: 'boom' }, { status: 500 });
      })
    );
    renderList();
    expect(await screen.findByText('boom')).toBeInTheDocument();
  });

  test('clicking "View →" navigates to the detail view with the id param', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([{ id: 'agt_1', name: 'Alpha' }]);
      })
    );
    renderList();

    await screen.findByText('Alpha');
    await userEvent.click(screen.getByRole('button', { name: 'View →' }));

    const probe = screen.getByTestId('nav-probe');
    expect(probe).toHaveTextContent('"mode":"detail"');
    expect(probe).toHaveTextContent('"agent_id":"agt_1"');
  });

  test('renders an x-naturali-engine-ref field as a link that opens the referenced resource', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([
          { id: 'agt_1', name: 'Alpha', project_id: 'proj_42' },
        ]);
      })
    );
    renderList(allModules());

    const link = await screen.findByRole('button', { name: 'proj_42' });
    await userEvent.click(link);

    const probe = screen.getByTestId('nav-probe');
    expect(probe).toHaveTextContent('"tag":"Projects"');
    expect(probe).toHaveTextContent('"mode":"detail"');
    expect(probe).toHaveTextContent('"project_id":"proj_42"');
  });

  test('renders an array ref field as one link per id', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([
          { id: 'agt_1', name: 'Alpha', active_tool_ids: ['tool_a', 'tool_b'] },
        ]);
      })
    );
    renderList(allModules());

    await screen.findByText('Alpha');
    const toolA = screen.getByRole('button', { name: 'tool_a' });
    expect(screen.getByRole('button', { name: 'tool_b' })).toBeInTheDocument();

    await userEvent.click(toolA);
    const probe = screen.getByTestId('nav-probe');
    expect(probe).toHaveTextContent('"tag":"Tools"');
    expect(probe).toHaveTextContent('"tool_id":"tool_a"');
  });

  test('does not link a nested ref when the parent id is unavailable', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([
          { id: 'agt_1', name: 'Alpha', session_id: 'ses_1' },
        ]);
      })
    );
    renderList(allModules());

    expect(await screen.findByText('ses_1')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'ses_1' })
    ).not.toBeInTheDocument();
  });

  test('links a nested ref when the row carries the parent id', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([
          {
            id: 'agt_1',
            name: 'Alpha',
            agent_id: 'agt_7',
            session_id: 'ses_9',
          },
        ]);
      })
    );
    renderList(allModules());

    const link = await screen.findByRole('button', { name: 'ses_9' });
    await userEvent.click(link);

    const probe = screen.getByTestId('nav-probe');
    expect(probe).toHaveTextContent('"tag":"Sessions"');
    expect(probe).toHaveTextContent('"mode":"detail"');
    expect(probe).toHaveTextContent('"agent_id":"agt_7"');
    expect(probe).toHaveTextContent('"session_id":"ses_9"');
  });

  test('links a nested ref using a parent id from the current path params', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([
          { id: 'agt_1', name: 'Alpha', session_id: 'ses_3' },
        ]);
      })
    );
    renderList(allModules(), { agent_id: 'agt_5' });

    const link = await screen.findByRole('button', { name: 'ses_3' });
    await userEvent.click(link);

    const probe = screen.getByTestId('nav-probe');
    expect(probe).toHaveTextContent('"tag":"Sessions"');
    expect(probe).toHaveTextContent('"agent_id":"agt_5"');
    expect(probe).toHaveTextContent('"session_id":"ses_3"');
  });

  test('renders a ref field as plain text when no modules are provided', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([
          { id: 'agt_1', name: 'Alpha', project_id: 'proj_42' },
        ]);
      })
    );
    renderList();

    expect(await screen.findByText('proj_42')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'proj_42' })
    ).not.toBeInTheDocument();
  });

  test('clicking Create navigates to the create form', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([]);
      })
    );
    renderList();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Create' })
    );
    expect(screen.getByTestId('nav-probe')).toHaveTextContent(
      '"mode":"create"'
    );
  });

  test('paginates: shows at most 15 rows, next/prev buttons cycle pages', async () => {
    const items = Array.from({ length: 16 }, (_, i) => {
      return {
        id: `item_${i}`,
        name: `Item ${i}`,
      };
    });
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json(items);
      })
    );
    renderList();

    await screen.findByText('Item 0');
    expect(screen.queryByText('Item 15')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));

    expect(await screen.findByText('Item 15')).toBeInTheDocument();
    expect(screen.queryByText('Item 0')).not.toBeInTheDocument();
  });

  test('renders a status badge instead of plain text for status columns', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([
          { id: 'agt_1', name: 'Alpha', status: 'active' },
          { id: 'agt_2', name: 'Beta', status: 'inactive' },
        ]);
      })
    );
    renderList();

    // "Active" appears both as a filter chip and in the row cell; both are badges.
    const actives = await screen.findAllByText('Active');
    expect(actives.length).toBeGreaterThanOrEqual(1);
    for (const el of actives) {
      expect(el).toHaveClass('rounded-full');
    }
    for (const el of screen.getAllByText('Inactive')) {
      expect(el).toHaveClass('rounded-full');
    }
  });

  test('search filters items client-side across string fields', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([
          { id: 'agt_1', name: 'Alpha', model: 'gpt-4o' },
          { id: 'agt_2', name: 'Beta', model: 'claude' },
        ]);
      })
    );
    renderList();

    await screen.findByText('Alpha');
    await userEvent.type(screen.getByPlaceholderText(/search/i), 'claude');

    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
  });

  test('status filter chips narrow the list to the selected status', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([
          { id: 'agt_1', name: 'Alpha', status: 'active' },
          { id: 'agt_2', name: 'Beta', status: 'inactive' },
        ]);
      })
    );
    renderList();

    await screen.findByText('Alpha');
    await userEvent.click(screen.getByRole('button', { name: /^inactive$/i }));

    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^all$/i }));
    expect(screen.getByText('Alpha')).toBeInTheDocument();
  });

  test('empty state offers a "Create your first" CTA that navigates to create', async () => {
    server.use(
      http.get('*/api/v1/agents', () => {
        return HttpResponse.json([]);
      })
    );
    renderList();

    const cta = await screen.findByRole('button', {
      name: /create your first/i,
    });
    await userEvent.click(cta);
    expect(screen.getByTestId('nav-probe')).toHaveTextContent(
      '"mode":"create"'
    );
  });
});
