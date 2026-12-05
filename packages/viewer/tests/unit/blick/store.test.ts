import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { SessionManager } from '#engine/interview/session.js';
import { loadBlickData, openBlickStore, blickDbPath } from '#viewer/blick/store.js';

describe('blick 저장소 열기', () => {
  let home: string;
  let prevHome: string | undefined;

  beforeEach(() => {
    home = resolve(`.gestalt-test/blick-home-${randomUUID()}`);
    prevHome = process.env.GESTALT_HOME;
    process.env.GESTALT_HOME = home;
  });

  afterEach(() => {
    if (prevHome === undefined) delete process.env.GESTALT_HOME;
    else process.env.GESTALT_HOME = prevHome;
    rmSync(home, { recursive: true, force: true });
  });

  it('GESTALT_HOME 아래 events.db를 본다', () => {
    expect(blickDbPath()).toBe(join(home, '.gestalt', 'events.db'));
  });

  it('db가 없으면 null을 돌려주고 파일도 디렉토리도 만들지 않는다', () => {
    expect(openBlickStore()).toBeNull();
    expect(existsSync(blickDbPath())).toBe(false);
    expect(existsSync(home)).toBe(false);
  });

  it('쓰는 쪽이 남긴 세션을 읽기 전용으로 복원한다. 레포 정보가 없는 옛 이벤트도 읽힌다', () => {
    const writer = new EventStore(blickDbPath());
    new SessionManager(writer).create('새 인터뷰', 'greenfield', {
      repoRoot: '/work/repo-a',
      worktreePath: '/work/repo-a',
      branch: 'main',
    });
    writer.append('interview', 'old-1', EventType.INTERVIEW_SESSION_STARTED, {
      topic: '옛 인터뷰',
      projectType: 'greenfield',
    });
    writer.close();

    const store = openBlickStore()!;
    try {
      const data = loadBlickData(store);
      expect(data.executes).toEqual([]);
      expect(data.specs).toEqual([]);
      const byTopic = new Map(data.interviews.map((i) => [i.topic, i]));
      expect(byTopic.get('새 인터뷰')!.origin).toEqual({
        repoRoot: '/work/repo-a',
        worktreePath: '/work/repo-a',
        branch: 'main',
      });
      expect(byTopic.get('옛 인터뷰')!.origin ?? {}).toEqual({});
      expect(() =>
        store.append('interview', 'x', EventType.INTERVIEW_SESSION_STARTED, {}),
      ).toThrow();
    } finally {
      store.close();
    }
  });
});
