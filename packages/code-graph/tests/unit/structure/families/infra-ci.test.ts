import { describe, expect, it } from 'vitest';
import type { Extractor } from '#code-graph/structure/extractor.js';
import { infraCiExtractors } from '#code-graph/structure/families/infra-ci.js';
import { parseResourceId } from '#code-graph/structure/families/infra-azure.js';
import { aspireType } from '#code-graph/structure/families/infra-aspire.js';
import { configAddress, topLevelAttrs } from '#code-graph/structure/families/infra-terraform.js';
import { selects } from '#code-graph/structure/families/infra-tetragon.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import { expectFixtureMatches, extractFixture } from '../../../helpers/structure-fixture.js';

function extractor(id: string): Extractor {
  const ex = infraCiExtractors.find((e) => e.id === id);
  if (!ex) throw new Error(`${id} 추출기가 없습니다`);
  return ex;
}

async function doc(id: string): Promise<StructureDocument> {
  return parseDocument(await extractFixture(extractor(id)));
}

const ids = (d: StructureDocument) => d.items.map((i) => i.id);
const rels = (d: StructureDocument) => d.relations.map((r) => r.id);
const attrs = (d: StructureDocument, id: string) => d.items.find((i) => i.id === id)?.attributes;

describe('인프라와 CI 묶음', () => {
  it.each(infraCiExtractors.map((e) => [e.id, e] as const))(
    '%s fixture 출력이 기대 JSON과 같다',
    async (_id, ex) => {
      await expectFixtureMatches(ex);
    },
  );

  it('툴체인을 돌릴 수 있는 셋은 미리 뽑은 출력을 주면 툴체인 없이 돈다', () => {
    const tier = Object.fromEntries(infraCiExtractors.map((e) => [e.id, e.riskTier]));
    expect(tier).toEqual({
      'aspire-app-model': 'read-only',
      'azure-what-if': 'toolchain',
      'github-agentic-workflows': 'read-only',
      'terraform-infrastructure': 'toolchain',
      'terraform-modules': 'read-only',
      'tetragon-policies': 'toolchain',
    });
    const tf = extractor('terraform-infrastructure');
    expect(tf.executesToolchain?.({ planJsonPath: 'plan.json' })).toBe(false);
    expect(tf.executesToolchain?.({})).toBe(true);
    const tetragon = extractor('tetragon-policies');
    expect(tetragon.executesToolchain?.({})).toBe(false);
    expect(tetragon.executesToolchain?.({ kustomize: { path: 'k8s' } })).toBe(true);
    expect(tetragon.toolchainCommand?.({ kustomize: { path: 'k8s' } })).toBe('kustomize');
    const az = extractor('azure-what-if');
    expect(az.isConfigured?.({})).toBe(false);
    expect(az.isConfigured?.({ templateFile: 'main.bicep' })).toBe(true);
  });

  describe('terraform', () => {
    it('modules는 주석과 heredoc, .terraform 아래를 읽지 않고 로컬 모듈 호출을 잇는다', async () => {
      const d = await doc('terraform-modules');
      expect(ids(d).some((id) => id.includes('commented') || id.includes('cached'))).toBe(false);
      expect(rels(d)).toContain('calls(module-call:.#module.db -> module:modules/db)');
      expect(
        d.relations.find(
          (r) => r.id.endsWith('-> resource:.#aws_vpc.main)') && r.from.includes('aws_instance'),
        )?.attributes,
      ).toEqual({
        dependsOn: true,
      });
    });

    it('infrastructure는 지우고 다시 만드는 plan을 replace로 보고 인스턴스마다 참조를 잇는다', async () => {
      const d = await doc('terraform-infrastructure');
      expect(attrs(d, 'resource:aws_instance.web')?.['action']).toBe('replace');
      expect(rels(d)).toContain(
        'references(resource:aws_instance.web -> resource:aws_subnet.public[1])',
      );
      expect(rels(d).some((r) => r.includes('aws_db_instance.this -> module:module.db'))).toBe(
        false,
      );
    });

    it('topLevelAttrs는 중첩 블록 안 속성을 안 줍고 configAddress는 인덱스를 뗀다', () => {
      const attrs = topLevelAttrs('a = 1\nlifecycle {\n  b = 2\n}\nc = {\n  d = 3\n}\n');
      expect([...attrs.keys()]).toEqual(['a', 'c']);
      expect(configAddress('module.a["x"].aws_instance.web[0]')).toBe('module.a.aws_instance.web');
    });
  });

  describe('azure-what-if', () => {
    it('자식 리소스는 부모 리소스에, 나머지는 리소스 그룹에 담고 하위 경로가 붙은 ID도 참조로 본다', async () => {
      const d = await doc('azure-what-if');
      const site =
        '/subscriptions/00000000-0000-0000-0000-000000000000/resourcegroups/rg-shop/providers/microsoft.web/sites/app-shop';
      expect(rels(d)).toContain(`contains(resource:${site} -> resource:${site}/config/web)`);
      expect(rels(d).filter((r) => r.startsWith(`references(resource:${site} ->`))).toHaveLength(2);
      expect(attrs(d, `resource:${site}`)?.['changedProperties']).toEqual([
        'properties.siteConfig.alwaysOn',
        'tags.env',
      ]);
    });

    it('parseResourceId는 범위와 타입, 부모를 나눈다', () => {
      expect(
        parseResourceId(
          '/subscriptions/s/resourceGroups/rg/providers/Microsoft.Web/sites/app/config/web',
        ),
      ).toEqual({
        scope: ['subscriptions', 's', 'resourceGroups', 'rg'],
        type: 'Microsoft.Web/sites/config',
        name: 'app/web',
        parent: '/subscriptions/s/resourceGroups/rg/providers/Microsoft.Web/sites/app',
      });
      expect(parseResourceId('/subscriptions/s')).toBeUndefined();
    });
  });

  describe('aspire-app-model', () => {
    it('변수에 담은 리소스를 따라 참조와 대기를 잇고 테스트 프로젝트의 AppHost는 건너뛴다', async () => {
      const d = await doc('aspire-app-model');
      expect(rels(d)).toEqual(
        expect.arrayContaining([
          'contains(resource:postgres -> resource:catalogdb)',
          'references(resource:web -> resource:api)',
          'waits-for(resource:api -> resource:migrations)',
        ]),
      );
      expect(ids(d)).not.toContain('resource:test-cache');
      expect(ids(d)).not.toContain('resource:ghost');
    });

    it('aspireType은 메서드 이름을 케밥 꼴 종류로 바꾼다', () => {
      expect(aspireType('AddAzureCosmosDB')).toBe('azure-cosmos-db');
      expect(aspireType('AddNpmApp')).toBe('npm-app');
    });
  });

  describe('tetragon-policies', () => {
    it('막는 동작이 있는 훅과 정책을 enforce로 표시하고 네임스페이스와 셀렉터로 워크로드를 잇는다', async () => {
      const d = await doc('tetragon-policies');
      expect(attrs(d, 'policy:shop#block-shell')?.['enforce']).toBe(true);
      expect(attrs(d, 'policy:file-monitor')?.['enforce']).toBeUndefined();
      expect(rels(d).filter((r) => r.startsWith('applies-to'))).toEqual([
        'applies-to(policy:file-monitor -> workload:shop#Deployment#api)',
        'applies-to(policy:shop#block-shell -> workload:shop#Deployment#api)',
      ]);
      expect(attrs(d, 'hook:file-monitor#kprobe#fd_install')?.['args']).toEqual(['int', 'file']);
    });

    it('selects는 matchLabels와 matchExpressions를 둘 다 본다', () => {
      const sel = {
        labels: { app: 'api' },
        expressions: [{ key: 'tier', operator: 'NotIn', values: ['db'] }],
      };
      expect(selects(sel, { app: 'api', tier: 'web' })).toBe(true);
      expect(selects(sel, { app: 'api', tier: 'db' })).toBe(false);
      expect(selects(undefined, {})).toBe(true);
    });
  });

  describe('github-agentic-workflows', () => {
    it('front matter에 on이 없는 공용 조각과 README는 워크플로로 안 세고 imports를 따라간다', async () => {
      const d = await doc('github-agentic-workflows');
      expect(ids(d).filter((id) => id.startsWith('workflow:'))).toEqual([
        'workflow:docs-bot',
        'workflow:issue-triage',
        'workflow:issue-triage-weekly',
      ]);
      expect(rels(d)).toContain(
        'imports(import:.github/workflows/shared/guard-prompt.md -> import:.github/workflows/shared/tools.md)',
      );
      expect(attrs(d, 'import:.github/workflows/shared/guard-prompt.md')?.['class']).toBe(
        'guardrail',
      );
    });

    it('gh-aw 기본값을 채우고 lock 파일 유무와 옛 필드 이름을 남긴다', async () => {
      const d = await doc('github-agentic-workflows');
      expect(attrs(d, 'workflow:docs-bot')).toMatchObject({
        engine: 'copilot',
        timeoutMinutes: 20,
        lock: 'missing',
      });
      expect(attrs(d, 'workflow:issue-triage')).toMatchObject({
        lock: 'present',
        secrets: ['TRIAGE_TOKEN'],
      });
      expect(attrs(d, 'workflow:issue-triage-weekly')).toMatchObject({
        deprecated: ['timeout_minutes'],
        model: 'gpt-5',
      });
    });
  });
});
