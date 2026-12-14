import { describe, expect, it } from 'vitest';
import {
  goPlugin,
  javaPlugin,
  kotlinPlugin,
  objcPlugin,
  pythonPlugin,
  rustPlugin,
  swiftPlugin,
  typescriptPlugin,
} from '#code-graph/code-graph/plugins/index.js';
import { LineGraphBuilder } from '#code-graph/code-graph/plugins/line-plugin.js';
import { EdgeKind, NodeKind } from '#code-graph/code-graph/types.js';
import type { AnalyzerPlugin, ParseResult } from '#code-graph/code-graph/types.js';

// 정규식 플러그인 일곱 개의 parse() 결과를 그대로 고정한다. 노드 id 꼴과 엣지 종류는
// 그래프 DB와 blast-radius, 구조 추출이 읽는 계약이라 플러그인을 고쳐도 결과가 같아야 한다.
// 매번 바뀌는 updatedAt과 fileHash만 빼고 비교한다.
function stable(result: ParseResult) {
  return {
    nodes: result.nodes.map(({ updatedAt: _u, fileHash: _h, ...rest }) => rest),
    edges: result.edges.map(({ updatedAt: _u, ...rest }) => rest),
  };
}

function isTestPath(plugin: AnalyzerPlugin, filePath: string, content = ''): boolean {
  return plugin.parse(filePath, content).nodes[0]!.isTest;
}

const GO = `package acme

import "fmt"
import "github.com/acme/core"

import (
	"strings"
	"github.com/acme/util"
	alias "github.com/acme/alias/pkg"
	"github.com/acme/util"
)

type Store struct {
	name string
}

type Reader interface {
	Read() string
}

type ID int

func New() *Store {
	return &Store{}
}

func (s *Store) Get(key string) string {
	return key
}

	func indented() {}

func New() *Store {
	return nil
}
`;

const JAVA = `package com.acme;

import java.util.List;
import static org.junit.Assert.assertEquals;
import java.util.List;

public static void beforeClass() {
}

public interface Repository {
    String find(String id);
}

public abstract class Base {
}

public class UserService extends Base implements Repository, Closeable {
    private final List<String> names;

    public String find(String id) {
        if (id == null) return null;
        return id;
    }

    // public void commented() {
    public static void main(String[] args) {
    }

    private void find(int x) {
    }
}

enum Color { RED, GREEN }
`;

const KOTLIN = `package com.acme

import kotlinx.coroutines.launch
import java.io.File
import Foo
import kotlinx.coroutines.launch

// class Commented
data class User(val name: String) : Base(name), Serializable
interface Repo
object Registry : Repo, Other
sealed class Result
open class Child : Parent()

fun topLevel(x: Int): Int = x

class Service {
    suspend fun load() {}
    private inline fun <T> cast(v: Any): T = v as T
    override fun toString(): String = "s"
}

fun topLevel(y: String) {}
`;

const SWIFT = `import Foundation
import UIKit
import Foundation

public protocol Fetching {
    func fetch() -> Data
}

final class ViewController: UIViewController, Fetching {
    override func viewDidLoad() {
    }
    private func helper<T>(_ v: T) {}
}

struct Point {
    static func origin() -> Point { Point() }
}

actor Counter {}

extension ViewController {
    func extra() {}
}

func fetch() {}
`;

const RUST = `use crate::store::Store;
use super::util;
use std::collections::HashMap;
use self::inner::Thing;
use crate::store::Store;

pub struct Config {
    name: String,
}

pub enum Mode { A, B }

pub trait Runner {
    fn run(&self);
}

pub async fn start() {}

impl Config {
    pub fn new() -> Self { Config { name: String::new() } }
    fn helper<T>(v: T) {}
}

fn start() {}
`;

const RUST_WITH_TESTS = `pub fn add(a: i32, b: i32) -> i32 { a + b }

#[cfg(test)]
mod tests {
    #[test]
    fn adds() {}
}
`;

const PYTHON = `import os
from . import sibling
from .models import User
from ..core.base import Base
from typing import List
from .models import Account

class Animal(Base, object):
    class Meta:
        pass

    def speak(self):
        pass

    async def run(self):
        def inner():
            pass

class Plain:
    pass

class Dog(Animal):
    pass

def helper():
    pass

async def fetch():
    pass

def helper():
    pass
`;

const OBJC = `#import <Foundation/Foundation.h>
#import "Helper.h"
#import "../Shared/Util.h"
#import "Helper.h"

- (void)beforeInterface;

@interface Widget : NSObject
- (void)render;
+ (instancetype)shared;
@end

@implementation Widget
- (void)render {
}
+ (instancetype)shared {
    return nil;
}
@end

@implementation Gadget
- (NSString *)title {
    return @"";
}
@end

- (void)orphan;
`;

describe('정규식 언어 플러그인 parse() 결과 고정', () => {
  it('go — import 한 줄과 import 블록, struct, interface, 메서드, 중복 선언', () => {
    expect(stable(goPlugin.parse('/repo/pkg/acme/store.go', GO))).toMatchSnapshot();
  });

  it('java — import, interface, 상속 클래스, 클래스 안 메서드만, 중복 선언', () => {
    expect(stable(javaPlugin.parse('/repo/src/main/UserService.java', JAVA))).toMatchSnapshot();
  });

  it('kotlin — import, 주석 줄 건너뛰기, 상속, 함수, 중복 선언', () => {
    expect(stable(kotlinPlugin.parse('/repo/app/src/main/Service.kt', KOTLIN))).toMatchSnapshot();
  });

  it('swift — import, protocol, class와 struct와 actor, extension 안 함수, 중복 선언', () => {
    expect(stable(swiftPlugin.parse('/repo/Sources/App/View.swift', SWIFT))).toMatchSnapshot();
  });

  it('rust — use, struct, enum, trait, 함수, 중복 선언', () => {
    expect(stable(rustPlugin.parse('/repo/src/config.rs', RUST))).toMatchSnapshot();
  });

  it('rust — #[cfg(test)]가 있으면 경로와 무관하게 모든 노드가 테스트다', () => {
    expect(stable(rustPlugin.parse('/repo/src/math.rs', RUST_WITH_TESTS))).toMatchSnapshot();
  });

  it('python — 상대 import만 엣지, 들여쓰기 0과 4의 함수만, 다중 상속, 중복 선언', () => {
    expect(stable(pythonPlugin.parse('/repo/app/animals.py', PYTHON))).toMatchSnapshot();
  });

  it('objc — #import 두 꼴, @interface와 @implementation, @end 밖 메서드 무시', () => {
    expect(stable(objcPlugin.parse('/repo/Sources/Widget.m', OBJC))).toMatchSnapshot();
  });
});

describe('정규식 언어 플러그인 엣지 경계', () => {
  it('python — 절대 경로 from import도 엣지가 되고 같은 대상은 한 번만 남는다', () => {
    const { edges } = stable(
      pythonPlugin.parse(
        '/repo/app/a.py',
        'from /abs/pkg import thing\nfrom /abs/pkg import other\n',
      ),
    );
    expect(edges).toEqual([
      {
        kind: EdgeKind.IMPORTS_FROM,
        sourceId: 'file:/repo/app/a.py',
        targetId: 'file:/abs/pkg',
        line: 1,
      },
    ]);
  });

  it('java — 같은 부모를 두 번 상속해도 INHERITS 엣지는 하나다', () => {
    const { edges } = javaPlugin.parse(
      '/repo/src/main/A.java',
      'public class A extends Base {\n}\npublic class A extends Base {\n}\n',
    );
    expect(edges.filter((e) => e.kind === EdgeKind.INHERITS)).toHaveLength(1);
  });

  it('kotlin — 같은 부모를 두 번 상속해도 INHERITS 엣지는 하나다', () => {
    const { edges } = kotlinPlugin.parse(
      '/repo/src/main/A.kt',
      'class A : Base()\nclass A : Base()\n',
    );
    expect(edges.filter((e) => e.kind === EdgeKind.INHERITS)).toHaveLength(1);
  });
});

function declarationNames(result: ParseResult, kind: NodeKind): string[] {
  return result.nodes.filter((n) => n.kind === kind).map((n) => n.name);
}

describe('정규식 언어 플러그인 선언 인식', () => {
  it('java — // 줄과 /* */ 구간 안의 메서드는 노드로 만들지 않는다', () => {
    const src = [
      'public class A {',
      '    // public void lineComment() {',
      '    /* public void inlineBlock() { */ public void afterBlock() {',
      '    }',
      '    /**',
      '     * public void insideJavadoc() {',
      '     */',
      '    public void kept() {',
      '    }',
      '    /* public void openBlock() {',
      '    public void stillComment() {',
      '    */ public void afterClose() {',
      '    }',
      '}',
    ].join('\n');
    const result = javaPlugin.parse('/repo/src/main/A.java', src);
    expect(declarationNames(result, NodeKind.Function)).toEqual([
      'afterBlock',
      'kept',
      'afterClose',
    ]);
  });

  it('kotlin — 이름 앞 타입 매개변수 함수, 주 생성자 뒤 상속, 점 없는 import', () => {
    const src = [
      'import Foo',
      'fun <T> identity(v: T): T = v',
      'data class User(val name: String) : Base(name), Serializable',
      'class Box<T> private constructor(val v: T) : Holder()',
    ].join('\n');
    const filePath = '/repo/src/main/User.kt';
    const result = kotlinPlugin.parse(filePath, src);
    expect(declarationNames(result, NodeKind.Function)).toEqual(['identity']);
    expect(
      result.edges
        .filter((e) => e.kind !== EdgeKind.CONTAINS)
        .map((e) => [e.kind, e.sourceId, e.targetId]),
    ).toEqual([
      [EdgeKind.IMPORTS_FROM, `file:${filePath}`, 'file:Foo'],
      [EdgeKind.INHERITS, `class:${filePath}:User`, `class:${filePath}:Base`],
      [EdgeKind.INHERITS, `class:${filePath}:Box`, `class:${filePath}:Holder`],
    ]);
  });

  it('go — 별칭 붙은 import와 들여쓴 func', () => {
    const src = [
      'import single "github.com/acme/single"',
      'import (',
      '\talias "github.com/acme/alias"',
      '\t_ "github.com/acme/blank"',
      '\t. "github.com/acme/dot"',
      ')',
      '\tfunc indented() {}',
      '  func (s *Store) Method() {}',
    ].join('\n');
    const result = goPlugin.parse('/repo/pkg/a.go', src);
    expect(declarationNames(result, NodeKind.Function)).toEqual(['indented', 'Method']);
    expect(
      result.edges.filter((e) => e.kind === EdgeKind.IMPORTS_FROM).map((e) => e.targetId),
    ).toEqual([
      'file:github.com/acme/single',
      'file:github.com/acme/alias',
      'file:github.com/acme/blank',
      'file:github.com/acme/dot',
    ]);
  });

  it('python — 중첩 클래스는 바깥 클래스가 품고 깊이 들여쓴 메서드도 잡되 함수 안 함수는 건너뛴다', () => {
    const src = [
      'class Outer:',
      '    class Inner:',
      '        def inner_method(self):',
      '            def local():',
      '                pass',
      '    if TYPE_CHECKING:',
      '        def typed(self):',
      '            """',
      'def in_docstring():',
      '            """',
      '            pass',
      '    def outer_method(self):',
      '        pass',
      'def top():',
      '    class Local:',
      '        def local_method(self):',
      '            pass',
    ].join('\n');
    const filePath = '/repo/app/nested.py';
    const result = pythonPlugin.parse(filePath, src);
    expect(declarationNames(result, NodeKind.Function)).toEqual([
      'inner_method',
      'typed',
      'outer_method',
      'top',
      'local_method',
    ]);
    const classContainers = result.edges
      .filter((e) => e.kind === EdgeKind.CONTAINS && e.targetId.startsWith('class:'))
      .map((e) => [e.sourceId, e.targetId]);
    expect(classContainers).toEqual([
      [`file:${filePath}`, `class:${filePath}:Outer`],
      [`class:${filePath}:Outer`, `class:${filePath}:Inner`],
      [`file:${filePath}`, `class:${filePath}:Local`],
    ]);
  });

  it('objc — @interface와 @implementation에 같은 메서드가 있으면 노드는 @interface 쪽 하나다', () => {
    const src = [
      '@interface Widget : NSObject',
      '- (void)render;',
      '@end',
      '@implementation Widget',
      '- (void)render {',
      '}',
      '- (void)privateHelper {',
      '}',
      '@end',
    ].join('\n');
    const result = objcPlugin.parse('/repo/Sources/Widget.m', src);
    const methods = result.nodes
      .filter((n) => n.kind === NodeKind.Function)
      .map((n) => [n.name, n.lineStart]);
    expect(methods).toEqual([
      ['render', 2],
      ['privateHelper', 7],
    ]);
  });

  it('java — 문자열과 문자 리터럴 안의 주석 기호는 주석으로 보지 않는다', () => {
    const src = [
      'public class A {',
      '    @GetMapping(produces = "image/*")',
      '    public void afterAnnotation() {',
      '    }',
      '    String all = "*/*";',
      '    public void afterStarSlash() {',
      '    }',
      '    String esc = "\\" /* ";',
      '    public void afterEscapedQuote() {',
      '    }',
      "    char q = '\"'; // public void ghostAfterChar() {",
      '    public void afterCharQuote() {',
      '    }',
      '    // glob **/*.java',
      '    public void afterGlobComment() {',
      '    }',
      '    int x; // see /* foo',
      '    public void afterLineCommentOpen() {',
      '    }',
      '    /** see http://x.com */',
      '    public void afterJavadocUrl() {',
      '    }',
      "    char c = '\"'; int z = 1; /* open",
      '    public void insideCharBlock() {',
      '    }',
      '    */',
      '    int y; // public void ghost() {',
      '}',
    ].join('\n');
    const result = javaPlugin.parse('/repo/src/main/A.java', src);
    expect(declarationNames(result, NodeKind.Function)).toEqual([
      'afterAnnotation',
      'afterStarSlash',
      'afterEscapedQuote',
      'afterCharQuote',
      'afterGlobComment',
      'afterLineCommentOpen',
      'afterJavadocUrl',
    ]);
  });

  it('java — 여러 줄 텍스트 블록 안의 주석 기호는 주석으로 보지 않는다', () => {
    const src = [
      'class A {',
      '    String s = """',
      '        /*',
      '        """;',
      '    public void visible() {',
      '    }',
      '    String t = """',
      '        \\""" /*',
      '        """;',
      '    public void afterEscapedDelimiter() {',
      '    }',
      '}',
    ].join('\n');
    const result = javaPlugin.parse('/repo/src/main/A.java', src);
    expect(declarationNames(result, NodeKind.Function)).toEqual([
      'visible',
      'afterEscapedDelimiter',
    ]);
  });

  it('kotlin — 한 단계 중첩한 타입 매개변수와 함수 타입 생성자 인자', () => {
    const src = [
      'fun <T : Comparable<T>> sorted(list: List<T>): List<T> = list',
      'class A<T : Comparable<T>>(val x: Int) : Base()',
      'class Foo(val f: (Int) -> Unit) : Base()',
    ].join('\n');
    const filePath = '/repo/src/main/Nested.kt';
    const result = kotlinPlugin.parse(filePath, src);
    expect(declarationNames(result, NodeKind.Function)).toEqual(['sorted']);
    expect(
      result.edges.filter((e) => e.kind === EdgeKind.INHERITS).map((e) => [e.sourceId, e.targetId]),
    ).toEqual([
      [`class:${filePath}:A`, `class:${filePath}:Base`],
      [`class:${filePath}:Foo`, `class:${filePath}:Base`],
    ]);
  });

  it('python — 주석 안 삼중따옴표, 다른 구분자 삼중따옴표, 이스케이프한 따옴표에 이어지는 선언을 놓치지 않는다', () => {
    const src = [
      'class C:',
      '    # """ not a docstring',
      '    def after_hash(self):',
      '        s = \'\'\'a """ b',
      'def in_single_triple():',
      "        '''",
      '        t = "\\" \'\'\'"',
      '    def after_escape(self):',
      '        pass',
    ].join('\n');
    const result = pythonPlugin.parse('/repo/app/strings.py', src);
    expect(declarationNames(result, NodeKind.Function)).toEqual(['after_hash', 'after_escape']);
  });

  it('python — 여러 줄 시그니처 메서드 안의 함수는 건너뛰고 모듈 함수 안 4칸 함수는 잡는다', () => {
    const src = [
      'class C:',
      '    def black(',
      '        self,',
      '    ) -> int:',
      '        def hidden():',
      '            pass',
      '        return 1',
      '    def after_black(self):',
      '        pass',
      'def module_func():',
      '    def helper():',
      '        pass',
    ].join('\n');
    const result = pythonPlugin.parse('/repo/app/black.py', src);
    expect(declarationNames(result, NodeKind.Function)).toEqual([
      'black',
      'after_black',
      'module_func',
      'helper',
    ]);
  });

  it('python — 괄호나 역슬래시로 이어지는 줄은 들여쓰기가 얕아도 스코프를 닫지 않는다', () => {
    const src = [
      'class C:',
      '    def annotated(self) -> tuple[',
      '        int,',
      '        str,',
      '    ]:',
      '        def hidden_after_annotation():',
      '            pass',
      '    def body(self):',
      '        value = (',
      '0',
      ')',
      '        table = {',
      "'k': 1,",
      '}',
      '        total = 1 + \\',
      '2',
      '        def hidden_after_continuation():',
      '            pass',
      '    def after_body(self):',
      '        pass',
    ].join('\n');
    const result = pythonPlugin.parse('/repo/app/continued.py', src);
    expect(declarationNames(result, NodeKind.Function)).toEqual([
      'annotated',
      'body',
      'after_body',
    ]);
  });

  it('python — 들여쓰기 없는 # 주석 줄은 스코프를 닫지 않는다', () => {
    const methodSrc = [
      'class C:',
      '    def m1(self):',
      '# c',
      '        def inner():',
      '            pass',
    ].join('\n');
    expect(
      declarationNames(pythonPlugin.parse('/repo/app/c1.py', methodSrc), NodeKind.Function),
    ).toEqual(['m1']);

    const classFile = '/repo/app/c2.py';
    const classSrc = ['class Outer:', '# c', '    class Inner:', '        pass'].join('\n');
    const contains = pythonPlugin
      .parse(classFile, classSrc)
      .edges.filter((e) => e.kind === EdgeKind.CONTAINS && e.targetId.startsWith('class:'))
      .map((e) => [e.sourceId, e.targetId]);
    expect(contains).toEqual([
      [`file:${classFile}`, `class:${classFile}:Outer`],
      [`class:${classFile}:Outer`, `class:${classFile}:Inner`],
    ]);
  });

  // 남은 한계: 노드 id가 파일 경로와 이름만으로 정해져 다른 바깥 클래스의 같은 이름 중첩 클래스가 노드 하나로 합쳐진다
  it('python — 바깥 클래스가 달라도 이름이 같은 중첩 클래스는 노드 하나로 합쳐져 CONTAINS가 양쪽 바깥 클래스에서 붙는다', () => {
    const filePath = '/repo/app/meta.py';
    const src = [
      'class A:',
      '    class Meta:',
      '        pass',
      'class B:',
      '    class Meta:',
      '        pass',
    ].join('\n');
    const metaParents = pythonPlugin
      .parse(filePath, src)
      .edges.filter((e) => e.kind === EdgeKind.CONTAINS && e.targetId === `class:${filePath}:Meta`)
      .map((e) => e.sourceId);
    expect(metaParents).toEqual([`class:${filePath}:A`, `class:${filePath}:B`]);
  });

  // 남은 한계: 메서드 id에 +와 - 구분이 없어 같은 이름의 클래스 메서드와 인스턴스 메서드는 노드 하나가 된다
  it('objc — 같은 이름의 + 메서드와 - 메서드는 노드 하나, 다른 클래스의 같은 이름 메서드는 각자 CONTAINS를 받는다', () => {
    const filePath = '/repo/Sources/Pair.m';
    const src = [
      '@implementation First',
      '+ (void)make {',
      '}',
      '- (void)make {',
      '}',
      '@end',
      '@implementation Second',
      '- (void)make {',
      '}',
      '@end',
    ].join('\n');
    const result = objcPlugin.parse(filePath, src);
    const makeNodes = result.nodes.filter((n) => n.kind === NodeKind.Function && n.name === 'make');
    expect(makeNodes.map((n) => n.lineStart)).toEqual([2, 8]);
    expect(
      result.edges
        .filter((e) => e.kind === EdgeKind.CONTAINS && e.targetId.endsWith(':make'))
        .map((e) => e.sourceId),
    ).toEqual([`class:${filePath}:First`, `class:${filePath}:Second`]);
  });
});

describe('LineGraphBuilder 엣지 중복 제거', () => {
  it('같은 종류와 양끝이면 한 번만 넣는다', () => {
    const graph = new LineGraphBuilder('/repo/a.java', '', false);
    const id = graph.addDeclaration(NodeKind.Class, 'A', 1);
    graph.addInherits(id, 'Base', 1);
    graph.addInherits(id, 'Base', 2);
    expect(graph.result().edges.filter((e) => e.kind === EdgeKind.INHERITS)).toHaveLength(1);
  });

  it('양끝이 같아도 종류가 다르면 둘 다 남긴다', () => {
    const graph = new LineGraphBuilder('/repo/a.java', '', false);
    const id = graph.addDeclaration(NodeKind.Class, 'A', 1);
    graph.addDeclaration(NodeKind.Class, 'Base', 1, id);
    graph.addInherits(id, 'Base', 1);
    const between = graph
      .result()
      .edges.filter((e) => e.sourceId === id && e.targetId === graph.idOf(NodeKind.Class, 'Base'))
      .map((e) => e.kind);
    expect(between).toEqual([EdgeKind.CONTAINS, EdgeKind.INHERITS]);
  });
});

describe('정규식 언어 플러그인 테스트 파일 판정', () => {
  const cases: [AnalyzerPlugin, string, boolean][] = [
    [goPlugin, '/repo/pkg/store.go', false],
    [goPlugin, '/repo/pkg/store_test.go', true],
    [goPlugin, '/repo/pkg/testdata/fixture.go', true],
    [javaPlugin, '/repo/src/main/User.java', false],
    [javaPlugin, '/repo/src/main/UserTest.java', true],
    [javaPlugin, '/repo/src/test/User.java', true],
    [javaPlugin, '/repo/tests/User.java', true],
    [kotlinPlugin, '/repo/src/main/User.kt', false],
    [kotlinPlugin, '/repo/src/main/UserTest.kt', true],
    [kotlinPlugin, '/repo/src/test/User.kt', true],
    [kotlinPlugin, '/repo/src/androidTest/User.kt', true],
    [swiftPlugin, '/repo/Sources/User.swift', false],
    [swiftPlugin, '/repo/Sources/UserTests.swift', true],
    [swiftPlugin, '/repo/Sources/UserTest.swift', true],
    [swiftPlugin, '/repo/Tests/User.swift', true],
    [rustPlugin, '/repo/src/lib.rs', false],
    [rustPlugin, '/repo/tests/integration.rs', true],
    [rustPlugin, '/repo/src/test/helpers.rs', true],
    [rustPlugin, '/repo/src/tests.rs', true],
    [pythonPlugin, '/repo/app/models.py', false],
    [pythonPlugin, '/repo/app/test_models.py', true],
    [pythonPlugin, '/repo/app/models_test.py', true],
    [pythonPlugin, '/repo/app/__tests__/models.py', true],
    [pythonPlugin, '/repo/tests/models.py', true],
    [pythonPlugin, '/repo/app/models.test.py', true],
    [objcPlugin, '/repo/Sources/Widget.m', false],
    [objcPlugin, '/repo/Sources/WidgetTest.m', true],
    [objcPlugin, '/repo/Sources/WidgetTests.m', true],
    [objcPlugin, '/repo/Tests/Widget.h', true],
  ];

  it.each(cases)('%s %s → %s', (plugin, filePath, expected) => {
    expect(isTestPath(plugin, filePath)).toBe(expected);
  });

  it('rust는 #[cfg(test)]가 든 내용이면 경로가 아니어도 테스트다', () => {
    expect(isTestPath(rustPlugin, '/repo/src/lib.rs', '#[cfg(test)]\nmod t {}')).toBe(true);
  });
});

describe('typescript 인터페이스와 타입 별칭 노드', () => {
  const TS = `// 저장소 설정
export interface Config {
  name: string;
}

export interface Config {
  extra: number;
}

/** 아이디 */
export type Id = string;

type Config = { other: boolean };

namespace Inner {
  export type Hidden = number;
}
`;

  it('같은 이름은 처음 선언 하나만 남기고 doc과 줄 범위를 그대로 담는다', () => {
    const { nodes } = stable(typescriptPlugin.parse('/repo/src/config.ts', TS));
    expect(nodes.filter((n) => n.kind === NodeKind.Type)).toMatchSnapshot();
  });

  it('type과 interface가 같은 이름이면 먼저 나온 쪽이 남는다', () => {
    const src = [
      'export type Foo = { a: string };',
      'export interface Foo { b: number }',
      'export interface Bar {}',
      'export type Bar = number;',
    ].join('\n');
    const { nodes } = stable(typescriptPlugin.parse('/repo/src/foo.ts', src));
    expect(nodes).toEqual([
      {
        id: 'file:/repo/src/foo.ts',
        kind: NodeKind.File,
        name: 'foo.ts',
        filePath: '/repo/src/foo.ts',
        isTest: false,
      },
      {
        id: 'type:/repo/src/foo.ts:Foo',
        kind: NodeKind.Type,
        name: 'Foo',
        filePath: '/repo/src/foo.ts',
        lineStart: 1,
        lineEnd: 1,
        isTest: false,
      },
      {
        id: 'type:/repo/src/foo.ts:Bar',
        kind: NodeKind.Type,
        name: 'Bar',
        filePath: '/repo/src/foo.ts',
        lineStart: 3,
        lineEnd: 3,
        isTest: false,
      },
    ]);
  });
});
