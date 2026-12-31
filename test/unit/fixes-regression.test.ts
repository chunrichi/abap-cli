import { describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  enumerateFugr,
  isFugrTopInclude,
  resolveFugrMemberSource,
} from '../../src/abap_cli/formats/fugr-layout.js';
import { resolveObject, resolveSourceTarget, normalizeRemoteSourceForCompare } from '../../src/abap_cli/core/resolve.js';
import { toCanonicalFuncSource } from '../../src/abap_cli/formats/func-pseudo.js';
import { verifyActivatedSources } from '../../src/abap_cli/clients/activation.js';
import { computeDiff } from '../../src/abap_cli/flows/search/diff.js';
import {
  fugrParentUrl,
  lockWithFugrFallback,
  mapTransportToRequest,
  pickCurrentUserTransport,
  resolveTransport,
  transportFromLock,
  transportInfoWithFugrFallback,
} from '../../src/abap_cli/core/transport.js';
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

  it('resolveTransport returns the lock header request under a foreign request', async () => {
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
    await expect(resolveTransport(client)).resolves.toBe('FOREIGN_REQ');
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
  it('returns the request header even when a current user task exists under it', async () => {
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
    await expect(resolveTransport(client)).resolves.toBe('REQ_OWN');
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
    await expect(resolveTransport(client)).resolves.toBe('123456');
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


describe('function module lock and transport fallbacks', () => {
  const FM_URL = `${GROUP}/fmodules/zfm_test`;
  const FM_SOURCE = `${GROUP}/fmodules/zfm_test/source/main`;

  it('derives the parent function group URL from FM object and source URLs', () => {
    expect(fugrParentUrl(FM_URL)).toBe(GROUP);
    expect(fugrParentUrl(FM_SOURCE)).toBe(GROUP);
    expect(fugrParentUrl('/sap/bc/adt/oo/classes/zcl_x')).toBeUndefined();
  });

  it('locks the parent function group when the function-module URI refuses the lock', async () => {
    const lock = vi.fn(async (url: string) => {
      if (url === FM_URL) throw new Error('not lockable');
      return { LOCK_HANDLE: 'group-lock', CORRNR: 'REQ_PARENT' };
    });
    const result = await lockWithFugrFallback({ lock } as never, FM_URL);
    expect(lock).toHaveBeenNthCalledWith(1, FM_URL);
    expect(lock).toHaveBeenNthCalledWith(2, GROUP);
    expect(result.lockUrl).toBe(GROUP);
    expect(result.lock.CORRNR).toBe('REQ_PARENT');
  });

  it('keeps the object lock when it succeeds and never probes the parent', async () => {
    const lock = vi.fn(async () => ({ LOCK_HANDLE: 'own-lock', CORRNR: 'REQ_OWN' }));
    const result = await lockWithFugrFallback({ lock } as never, FM_URL);
    expect(lock).toHaveBeenCalledTimes(1);
    expect(result.lockUrl).toBe(FM_URL);
  });

  it('prefers the lock CORRNR over the preselected transport', () => {
    expect(transportFromLock({ LOCK_HANDLE: 'h', CORRNR: 'REQ_LOCK' }, 'TASK_SELECTED')).toBe('REQ_LOCK');
    expect(transportFromLock({ LOCK_HANDLE: 'h', CORRNR: '' }, 'TASK_SELECTED')).toBe('TASK_SELECTED');
    expect(transportFromLock({ LOCK_HANDLE: 'h' }, undefined)).toBe('');
  });

  it('reads transport ownership from the parent group when the FM has no entries', async () => {
    const transportInfo = vi.fn(async (url: string) => {
      if (url === FM_SOURCE) return { TRANSPORTS: [] };
      if (url === GROUP) return { TRANSPORTS: [{ TRKORR: 'REQ_GROUP', AS4USER: 'ME' }] };
      return { TRANSPORTS: [] };
    });
    const info = await transportInfoWithFugrFallback<{ TRANSPORTS?: unknown[] }>(
      { transportInfo } as never,
      FM_SOURCE,
    );
    expect(info.TRANSPORTS).toEqual([{ TRKORR: 'REQ_GROUP', AS4USER: 'ME' }]);
    expect(transportInfo).toHaveBeenCalledWith(FM_SOURCE);
    expect(transportInfo).toHaveBeenCalledWith(GROUP);
  });

  it('keeps the object transport when the FM already reports one', async () => {
    const transportInfo = vi.fn(async () => ({ TRANSPORTS: [{ TRKORR: 'REQ_FM' }] }));
    const info = await transportInfoWithFugrFallback<{ TRANSPORTS?: unknown[] }>(
      { transportInfo } as never,
      FM_SOURCE,
    );
    expect(info.TRANSPORTS).toEqual([{ TRKORR: 'REQ_FM' }]);
    expect(transportInfo).toHaveBeenCalledTimes(1);
  });

  it('maps --tr task numbers to their enclosing request and leaves requests unchanged', async () => {
    const client = {
      getConfig: () => ({ sap: { username: 'ME' } }),
      userTransports: vi.fn(async () => ({
        workbench: [
          {
            modifiable: [
              {
                'tm:number': 'REQ_FOREIGN',
                'tm:owner': 'OTHER',
                tasks: [{ 'tm:number': 'TASK_ME', 'tm:owner': 'ME' }],
              },
              { 'tm:number': 'REQ_OWN', 'tm:owner': 'ME', tasks: [] },
            ],
          },
        ],
        customizing: [],
      })),
    } as never;
    await expect(mapTransportToRequest(client, 'TASK_ME')).resolves.toBe('REQ_FOREIGN');
    await expect(mapTransportToRequest(client, 'REQ_OWN')).resolves.toBe('REQ_OWN');
    await expect(mapTransportToRequest(client, 'UNKNOWN')).resolves.toBe('UNKNOWN');
    await expect(resolveTransport(client, 'TASK_ME')).resolves.toBe('REQ_FOREIGN');
  });

  it('falls back to transportDetails to map a task when userTransports is empty', async () => {
    const client = {
      getConfig: () => ({ sap: { username: 'ME' } }),
      userTransports: vi.fn(async () => ({ workbench: [], customizing: [] })),
      transportDetails: vi.fn(async (req: string) => ({ 'tm:number': req === 'TASK_X' ? 'REQ_PARENT' : req })),
    } as never;
    await expect(mapTransportToRequest(client, 'TASK_X')).resolves.toBe('REQ_PARENT');
    await expect(mapTransportToRequest(client, 'REQ_PARENT')).resolves.toBe('REQ_PARENT');
  });

  it('retries without the type filter when quickSearch hides a child type such as FUGR/FF', async () => {
    const fm = {
      'adtcore:name': 'ZCLI_TC_FM42',
      'adtcore:type': 'FUGR/FF',
      'adtcore:uri': '/sap/bc/adt/functions/groups/zcli_tc_fg42/fmodules/zcli_tc_fm42',
      'adtcore:packageName': '$TMP',
    };
    const searchObject = vi.fn(async (query: string, type?: string) => {
      if (type === 'FUGR/FF') return [];
      return query.includes('FM42') ? [fm] : [];
    });
    const resolved = await resolveObject({ searchObject } as never, 'ZCLI_TC_FM42', 'FUGR/FF');
    expect(resolved).toMatchObject({ name: 'ZCLI_TC_FM42', type: 'FUGR/FF', objectUrl: fm['adtcore:uri'] });
    expect(searchObject).toHaveBeenCalledWith('ZCLI_TC_FM42', undefined, expect.any(Number));
  });
});
