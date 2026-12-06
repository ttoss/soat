---
description: "Examples for common naturali engine SDK operations across every module, using a typed NaturaliEngineClient instance."
sidebar_position: 2
---

# SDK Usage Examples

All examples assume a `NaturaliEngineClient` instance ([setup](./introduction.md)).

```ts
import { NaturaliEngineClient } from '@naturali/engine-sdk';

const naturaliEngine = new NaturaliEngineClient({
  baseUrl: 'https://your-naturali-engine-server.com',
  token: 'sk_...',
});
```

## Users

→ [Users API](/docs/api/users/list-users)

```ts
const { error: bootstrapError } = await naturaliEngine.users.bootstrapUser({
  body: { username: 'admin', password: 'supersecret' },
});

if (bootstrapError) throw new Error(JSON.stringify(bootstrapError));

const { data: user, error } = await naturaliEngine.users.createUser({
  body: { username: 'alice', password: 'alicepass' },
});

if (error) throw new Error(JSON.stringify(error));
```

## Files

→ [Files API](/docs/api/files/list-files)

```ts
const form = new FormData();
form.append('file', fileBlob, 'report.pdf');

const { data: file, error: uploadError } = await naturaliEngine.files.uploadFile({
  body: form,
});

if (uploadError) throw new Error(JSON.stringify(uploadError));

const { data: content, error: downloadError } = await naturaliEngine.files.downloadFile({
  path: { file_id: file.id },
});

if (downloadError) throw new Error(JSON.stringify(downloadError));
```

## Documents

→ [Documents API](/docs/api/documents/list-documents)

```ts
const { error: createError } = await naturaliEngine.documents.createDocument({
  body: { title: 'Q1 Report', content: 'Revenue grew 20%...' },
});

if (createError) throw new Error(JSON.stringify(createError));

const { data: results, error: searchError } =
  await naturaliEngine.knowledge.searchKnowledge({
    body: { query: 'revenue growth', limit: 5 },
  });

if (searchError) throw new Error(JSON.stringify(searchError));
```

## Conversations

→ [Conversations API](/docs/api/conversations/list-conversations)

```ts
const { data: conv, error: convError } =
  await naturaliEngine.conversations.createConversation({
    body: { name: 'Support thread' },
  });

if (convError) throw new Error(JSON.stringify(convError));

const { error: msgError } = await naturaliEngine.conversations.addConversationMessage({
  path: { conversation_id: conv.id },
  body: { role: 'user', message: 'How do I reset my password?' },
});

if (msgError) throw new Error(JSON.stringify(msgError));

const { data: reply, error: genError } =
  await naturaliEngine.conversations.generateConversationMessage({
    path: { conversation_id: conv.id },
    query: { wait: true },
    body: { agent_id: 'agent_...' },
  });

if (genError) throw new Error(JSON.stringify(genError));

if (reply.status === 'completed') {
  console.log(reply.content); // AI-generated text
}
```

## Chats

→ [Chats API](/docs/api/chats/list-chats)

```ts
// Stateless
const { data, error: completionError } = await naturaliEngine.chats.createChatCompletion({
  body: { messages: [{ role: 'user', content: 'Summarize this.' }] },
});

if (completionError) throw new Error(JSON.stringify(completionError));

// Stateful
const { data: chat, error: chatError } = await naturaliEngine.chats.createChat({
  body: { instructions: 'You are a helpful assistant.' },
});

if (chatError) throw new Error(JSON.stringify(chatError));

const { data: reply, error: replyError } = await naturaliEngine.chats.createChatCompletion(
  {
    body: {
      chat_id: chat.id,
      messages: [{ role: 'user', content: 'Hello!' }],
    },
  }
);

if (replyError) throw new Error(JSON.stringify(replyError));
```

## Agents

→ [Agents](/docs/modules/agents)

```ts
const { data: agent, error: agentError } = await naturaliEngine.agents.createAgent({
  body: { name: 'my-agent', instructions: 'You are a helpful assistant.' },
});

if (agentError) throw new Error(JSON.stringify(agentError));

const { data: gen, error: genError } = await naturaliEngine.agents.createAgentGeneration({
  path: { agent_id: agent.id },
  query: { wait: true },
  body: {
    messages: [{ role: 'user', content: 'What files are available?' }],
  },
});

if (genError) throw new Error(JSON.stringify(genError));

// Handle client-side tool calls
if (gen.status === 'requires_action') {
  const toolCall = gen.required_action.tool_calls[0];

  const { error: toolError } = await naturaliEngine.agents.submitAgentToolOutputs({
    path: { agent_id: agent.id, generation_id: gen.generation_id },
    body: {
      tool_outputs: [{ tool_call_id: toolCall.id, output: '["file-1"]' }],
    },
  });

  if (toolError) throw new Error(JSON.stringify(toolError));
}
```

## Actors

→ [Actors API](/docs/api/actors/list-actors)

```ts
const { data: actor, error } = await naturaliEngine.actors.createActor({
  body: { name: 'Support Bot' },
});

if (error) throw new Error(JSON.stringify(error));
```

## Error codes

`ERROR_CODES` maps every code an error body carries in `error.code` to the HTTP status the server answers it with; `ErrorCode` is its key type. It is generated from the server's registry at SDK build.

```ts
import { ERROR_CODES, type ErrorCode } from '@naturali/engine-sdk';

const isNotFound = (code: ErrorCode) => {
  return ERROR_CODES[code].httpStatus === 404;
};
```

## SRNs

`buildSrn` builds a resource name from its steps, root first; `parseSrn` reads one back into steps. `buildSrn` is typed on `BUILT_IN_SRN_TYPES`, the server's built-in SRN types with the types each may sit under, generated from the server's registry at SDK build: a step whose type the table lacks, or that sits under a parent the table does not allow, fails typecheck. Only the last step may omit its id, naming a collection. `parseSrn` accepts every well-formed name; the server checks where its types may sit.

```ts
import { buildSrn, BUILT_IN_SRN_TYPES, parseSrn } from '@naturali/engine-sdk';

const memory = buildSrn({
  steps: [
    { type: 'project', id: 'proj_V1StGXR8Z5jdHi6B' },
    { type: 'memory_store', id: 'mstore_V1StGXR8Z5jdHi6B' },
    { type: 'memory', id: 'mem_V1StGXR8Z5jdHi6B' },
  ],
});

const parsed = parseSrn(memory);
const builtIn = Object.keys(BUILT_IN_SRN_TYPES);
```

A deployment that declares its own types (`types` in the [IAM registration file](/docs/modules/iam#deployment-registered-actions)) builds their names with `createSrnBuilder`, typed on the built-in types plus the declared ones. Declarations typed only as `string`, such as a file read at run time, leave every type open.

```ts
import { createSrnBuilder } from '@naturali/engine-sdk';

const { buildSrn } = createSrnBuilder({
  types: [{ type: 'channel', parents: ['project'] }],
});

const channel = buildSrn({
  steps: [
    { type: 'project', id: 'proj_V1StGXR8Z5jdHi6B' },
    { type: 'channel', id: 'chn_1' },
  ],
});
```
