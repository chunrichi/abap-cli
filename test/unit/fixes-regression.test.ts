import { describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  enumerateFugr,
  isFugrTopInclude,
  resolveFugrMemberSource,
} from '../../src/abap_cli/formats/fugr-layout.js';
import { resolveSourceTarget, normalizeRemoteSourceForCompare } from '../../src/abap_cli/core/resolve.js';
import { toCanonicalFuncSource } from '../../src/abap_cli/formats/func-pseudo.js';
import { verifyActivatedSources } from '../../src/abap_cli/clients/activation.js';
import { computeDiff } from '../../src/abap_cli/flows/search/diff.js';
import { pickCurrentUserTransport, resolveTransport } from '../../src/abap_cli/core/transport.js';
import { showTransport } from '../../src/abap_cli/flows/core/transport-ops.js';
import { asSearchString } from '../../src/abap_cli/core/search-result.js';
import { mapUsageReference } from '../../src/abap_cli/flows/search/where-used-ops.js';

const GROUP = '/sap/bc/adt/functions/groups/zfg';

function groupClient(overrides: Record<string, unknown> = {}) {
  const objectStructure = vi.fn(async (uri: string) => {
    if (uri === GROUP) {
      return {
        metaData: {
          'adtcore:name': 'ZFG',
          'adtcore:type': 'FUGR/F',
          'abapsource:sourceUri': 'source/main',
        },
      };
    }
    const name = (uri.split('/').pop() ?? '').toUpperCase();
    const type = uri.includes('/fmodules/') ? 'FUGR/FF' : uri.includes('/includes/') ? 'FUGR/I' : 'FUGR/I';
    return {
      metaData: {
        'adtcore:name': name,
        'adtcore:type': type,
        'adtcore:description': '',
        'abapsource:sourceUri': 'source/main',
      },
    };
  });
  return {
    client: {
      objectStructure,
      searchObject: vi.fn(async (query: string) => {
        if (query === 'LZFG*') {
          return [
            { 'adtcore:name': 'LZFG_TOP', 'adtcore:type': 'FUGR/I', 'adtcore:uri': `${GROUP}/includes/lzfg_top` },
          ];
        }
        if (query === '*ZFG*') return [];
        return [];
      }),
      getObjectSource: vi.fn(async (url: string) => {
        if (url.endsWith(`${GROUP}/source/main`)) return 'INCLUDE LZFG_F01.\n';
        return '';
      }),
      ...overrides,
    } as never,
    objectStructure,
  };
}

describe('FUGR pull — supplement includes missed by search', () => {
  it('reads a referenced include directly by its ADT URI and reports still-missing ones', async () => {
    const { client } = groupClient();
    const layout = await enumerateFugr(client, GROUP);
    expect(layout.includes.map((i) => i.name)).toContain('LZFG_F01');
    // LZFG_F01 was not in quickSearch; it was fetched from the main program INCLUDE list.
    expect(layout.missingIncludes).toBeUndefined();
  });

  it('records members that remain unreadable after direct lookup', async () => {
    const { client } = groupClient({
      getObjectSource: vi.fn(async (url: string) =>
        url.endsWith(`${GROUP}/source/main`) ? 'INCLUDE LZFG_MISSING.\n' : '',
      ),
      objectStructure: vi.fn(async (uri: string) => {
        if (uri === GROUP) {
          return {
            metaData: {
              'adtcore:name': 'ZFG',
              'adtcore:type': 'FUGR/F',
              'abapsource:sourceUri': 'source/main',
            },
          };
        }
        if (uri.includes('lzfg_missing')) {
          // Wrong resource name: must not be accepted as the missing include.
          return { metaData: { 'adtcore:name': 'ZFG', 'adtcore:type': 'FUGR/I', 'abapsource:sourceUri': 'source/main' } };
        }
        const name = (uri.split('/').pop() ?? '').toUpperCase();
        return { metaData: { 'adtcore:name': name, 'adtcore:type': 'FUGR/I', 'abapsource:sourceUri': 'source/main' } };
      }),
    });
    const layout = await enumerateFugr(client, GROUP);
    expect(layout.missingIncludes).toContain('LZFG_MISSING');
  });

  it('resolves a namespaced old-style TOP include through its direct ADT URI', async () => {
    const nsGroup = '/EXAMPLE/FOO';
    const nsUrl = '/sap/bc/adt/functions/groups/%2fexample%2ffoo';
    const topName = '/EXAMPLE/LFOOTOP';
    const client = {
      objectStructure: vi.fn(async (uri: string) => {
        if (uri === nsUrl) {
          return { metaData: { 'adtcore:name': nsGroup, 'adtcore:type': 'FUGR/F', 'abapsource:sourceUri': 'source/main' } };
        }
        if (uri.toLowerCase().includes('%2fexample%2flfootop')) {
          return { metaData: { 'adtcore:name': topName, 'adtcore:type': 'FUGR/I', 'adtcore:description': 'TOP', 'abapsource:sourceUri': 'source/main' } };
        }
        return { metaData: { 'adtcore:name': 'WRONG', 'adtcore:type': 'FUGR/I', 'abapsource:sourceUri': 'source/main' } };
      }),
      searchObject: vi.fn(async () => []),
      getObjectSource: vi.fn(async () => ''),
    } as never;
    const layout = await enumerateFugr(client, nsUrl);
    const top = layout.includes.find((i) => i.name === topName);
    expect(top).toBeDefined();
    expect(isFugrTopInclude(top!.name, nsGroup)).toBe(true);
  });
});

describe('FUGR member source resolution', () => {
  it('resolves a function module subtype to its own source URI, not the group main', async () => {
    const client = {
      objectStructure: vi.fn(async (uri: string) => {
        if (uri === GROUP) {
          return { metaData: { 'adtcore:name': 'ZFG', 'adtcore:type': 'FUGR/F', 'abapsource:sourceUri': 'source/main' } };
        }
        if (uri.includes('/fmodules/')) {
          return {
            metaData: {
              'adtcore:name': (uri.split('/').pop() ?? '').toUpperCase(),
              'adtcore:type': 'FUGR/FF',
              'adtcore:description': '',
              'abapsource:sourceUri': 'source/main',
            },
          };
        }
        return { metaData: { 'adtcore:name': 'LZFG_TOP', 'adtcore:type': 'FUGR/I', 'abapsource:sourceUri': 'source/main' } };
      }),
      searchObject: vi.fn(async (query: string) =>
        query === 'LZFG*'
          ? [{ 'adtcore:name': 'LZFG_TOP', 'adtcore:type': 'FUGR/I', 'adtcore:uri': `${GROUP}/includes/lzfg_top` }]
          : [],
      ),
      getObjectSource: vi.fn(async () => ''),
    } as never;
    const member = await resolveFugrMemberSource(
      client,
      { name: 'ZFG', type: 'FUGR/F', objectUrl: GROUP },
      'zfn_one.func',
    );
    expect(member?.sourceUrl).toBe(`${GROUP}/fmodules/zfn_one/source/main`);
    expect(member?.saplUrl).toBe(`${GROUP}/source/main`);
  });

  it('resolveSourceTarget keeps FUGR subtype-specific URLs and main context', async () => {
    const client = {
      objectStructure: vi.fn(async (uri: string) => {
        if (uri === GROUP) {
          return { metaData: { 'adtcore:name': 'ZFG', 'adtcore:type': 'FUGR/F', 'abapsource:sourceUri': 'source/main' } };
        }
        return { metaData: { 'adtcore:name': 'LZFG_TOP', 'adtcore:type': 'FUGR/I', 'abapsource:sourceUri': 'source/main' } };
      }),
      searchObject: vi.fn(async (query: string) =>
        query === 'LZFG*'
          ? [{ 'adtcore:name': 'LZFG_TOP', 'adtcore:type': 'FUGR/I', 'adtcore:uri': `${GROUP}/includes/lzfg_top` }]
          : [],
      ),
      getObjectSource: vi.fn(async () => ''),
    } as never;
    const target = await resolveSourceTarget(
      client,
      { name: 'ZFG', type: 'FUGR/F', objectUrl: GROUP },
      'lzfg_top.reps',
    );
    expect(target?.sourceUrl).toBe(`${GROUP}/includes/lzfg_top/source/main`);
    expect(target?.mainSourceUrl).toBe(`${GROUP}/source/main`);
  });

  it('resolveSourceTarget marks function modules as canonical-FUNC with the FM object URL', async () => {
    const client = {
      objectStructure: vi.fn(async (uri: string) => {
        if (uri === GROUP) {
          return { metaData: { 'adtcore:name': 'ZFG', 'adtcore:type': 'FUGR/F', 'abapsource:sourceUri': 'source/main' } };
        }
        return {
          metaData: {
            'adtcore:name': (uri.split('/').pop() ?? '').toUpperCase(),
            'adtcore:type': 'FUGR/FF',
            'adtcore:description': '',
            'abapsource:sourceUri': 'source/main',
          },
        };
      }),
      searchObject: vi.fn(async (query: string) =>
        query === 'LZFG*'
          ? [{ 'adtcore:name': 'LZFG_TOP', 'adtcore:type': 'FUGR/I', 'adtcore:uri': `${GROUP}/includes/lzfg_top` }]
          : [],
      ),
      getObjectSource: vi.fn(async () => ''),
    } as never;
    const target = await resolveSourceTarget(
      client,
      { name: 'ZFG', type: 'FUGR/F', objectUrl: GROUP },
      'zfn_one.func',
    );
    expect(target?.sourceUrl).toBe(`${GROUP}/fmodules/zfn_one/source/main`);
    expect(target?.objectUrl).toBe(`${GROUP}/fmodules/zfn_one`);
    expect(target?.canonicalFunc).toBe(true);
  });

  it('normalizes SAP-native FUNC source to canonical AFF form for compare', () => {
    const native = [
      'FUNCTION ZFN_ONE.',
      '*"----------------------------------------------------------------------',
      '*"*"Local Interface:',
      '*"  IMPORTING',
      '*"     VALUE(I_X) TYPE  I',
      '*"----------------------------------------------------------------------',
      '  WRITE i_x.',
      'ENDFUNCTION.',
      '',
    ].join('\n');
    const canonical = toCanonicalFuncSource(native);
    expect(normalizeRemoteSourceForCompare({ canonicalFunc: true }, native, 'ZFN_ONE')).toBe(canonical);
    expect(normalizeRemoteSourceForCompare({}, native, 'ZFN_ONE')).toBe(native);
  });
});

describe('post-activation active/latest verification', () => {
  const clientWith = (latest: string, active: string) => ({
    getObjectSource: vi.fn(async () => latest),
    getActiveObjectSource: vi.fn(async () => active),
  });

  it('passes when latest and active match', async () => {
    await expect(
      verifyActivatedSources(clientWith('SOURCE', 'SOURCE'), ['/x/source/main'], 'ZCL_X'),
    ).resolves.toBeUndefined();
  });

  it('throws ACTIVATION_FAILED when active source is stale', async () => {
    await expect(
      verifyActivatedSources(clientWith('NEW', 'OLD'), ['/x/source/main'], 'ZCL_X'),
    ).rejects.toMatchObject({ code: 'ACTIVATION_FAILED' });
  });
});

describe('abap diff — missing files', () => {
  it('returns NOT_FOUND for a missing relative path with a valid filename', async () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'diff-missing-'));
    await expect(
      computeDiff({} as never, { file: 'src/zcl_missing.clas.abap', cwd }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('transport selection under another user request', () => {
  it('pickCurrentUserTransport prefers the current user entry over a foreign request header', () => {
    const transports = [
      { TRKORR: 'FOREIGN_REQ', AS4USER: 'OTHER' },
      { TRKORR: 'MY_TASK', AS4USER: 'ME' },
    ];
    expect(pickCurrentUserTransport(transports, 'me')).toBe('MY_TASK');
    expect(pickCurrentUserTransport(transports, 'nobody')).toBe('FOREIGN_REQ');
  });

  it('resolveTransport returns the current user task under a foreign request', async () => {
    const client = {
      getConfig: () => ({ sap: { username: 'ME' } }),
      userTransports: vi.fn(async () => ({
        workbench: [
          {
            modifiable: [
              {
                'tm:number': 'FOREIGN_REQ',
                'tm:owner': 'OTHER',
                tasks: [
                  { 'tm:number': 'OTHER_TASK', 'tm:owner': 'OTHER' },
                  { 'tm:number': 'MY_TASK', 'tm:owner': 'ME' },
                ],
              },
            ],
          },
        ],
        customizing: [],
      })),
    } as never;
    await expect(resolveTransport(client)).resolves.toBe('MY_TASK');
  });
});

describe('non-string search result fields', () => {
  it('normalizes scalar values and rejects non-scalar names', () => {
    expect(asSearchString('ZCL_X')).toBe('ZCL_X');
    expect(asSearchString(123)).toBe('123');
    expect(asSearchString({})).toBe('');
    expect(asSearchString(null)).toBe('');
    expect(asSearchString(['a'])).toBe('');
  });

  it('drops where-used references whose name is not a scalar string', () => {
    expect(mapUsageReference({ 'adtcore:name': { bad: true }, uri: '/x' } as never)).toBeUndefined();
    expect(mapUsageReference({ 'adtcore:name': 'ZCL_X', uri: '/x' } as never)).toMatchObject({ name: 'ZCL_X', uri: '/x' });
    expect(mapUsageReference({ 'adtcore:name': 42, uri: '/x' } as never)).toMatchObject({ name: '42', uri: '/x' });
  });
});

describe('transport metadata type normalization and task selection', () => {
  it('prefers the current user task even when the request itself is owned by the user', async () => {
    const client = {
      getConfig: () => ({ sap: { username: 'ME' } }),
      userTransports: vi.fn(async () => ({
        workbench: [
          {
            modifiable: [
              {
                'tm:number': 'REQ_OWN',
                'tm:owner': 'ME',
                tasks: [
                  { 'tm:number': 'TASK_OTHER', 'tm:owner': 'OTHER' },
                  { 'tm:number': 'TASK_OWN', 'tm:owner': 'ME' },
                ],
              },
            ],
          },
        ],
        customizing: [],
      })),
    } as never;
    await expect(resolveTransport(client)).resolves.toBe('TASK_OWN');
  });

  it('accepts non-string transport metadata values', async () => {
    const client = {
      getConfig: () => ({ sap: { username: 'ME' } }),
      userTransports: vi.fn(async () => ({
        workbench: [
          {
            modifiable: [
              {
                'tm:number': 123456,
                'tm:owner': { prefixed: true },
                tasks: [{ 'tm:number': 654321, 'tm:owner': 'ME' }],
              },
            ],
          },
        ],
        customizing: [],
      })),
    } as never;
    await expect(resolveTransport(client)).resolves.toBe('654321');
    expect(pickCurrentUserTransport([{ TRKORR: 111, AS4USER: 'ME' }], 'me')).toBe('111');
  });

  it('normalizes numeric metadata fields returned by transportDetails', async () => {
    const client = {
      transportDetails: vi.fn(async () => ({
        'tm:number': 500001,
        'tm:desc': { bad: true },
        'tm:status': 'D',
        'tm:owner': 42,
        objects: [{ 'tm:name': 99, 'tm:type': 'PROG/P', 'tm:obj_info': 7 }],
        tasks: [{ 'tm:number': 500002, 'tm:desc': 'task', 'tm:status': 'D', 'tm:owner': 'ME', objects: [] }],
      })),
    } as never;
    const shown = await showTransport(client, '500001');
    expect(shown.number).toBe('500001');
    expect(shown.description).toBe('');
    expect(shown.owner).toBe('42');
    expect(shown.objects[0]).toEqual({ name: '99', type: 'PROG/P', status: '7', owner: '42' });
    expect(shown.tasks[0]).toMatchObject({ number: '500002', owner: 'ME' });
  });
});
