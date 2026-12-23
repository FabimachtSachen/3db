import {test} from 'node:test';
import assert from 'node:assert/strict';
import {acceptsFileType, matchingFiles} from '../src/projectSearch.ts';
import {compareSnapshots} from '../src/versionDiff.ts';

test('search combines file names and types, and unknown projects are not missing a 3MF', () => {
  const files = [{relativePath: 'Models/Bracket.STL', extension: 'STL'}, {relativePath: 'Printfiles/Test.3mf', extension: '3mf'}];
  assert.deepEqual(matchingFiles(files, 'BRACKET', 'stl'), [files[0]]);
  assert.deepEqual(matchingFiles(files, '.3MF', 'all'), [files[1]]);
  assert.deepEqual(matchingFiles(files, 'bracket', '3mf'), []);
  assert.equal(acceptsFileType([], 'missing3mf'), true);
  assert.equal(acceptsFileType(undefined, 'missing3mf'), false);
  assert.equal(acceptsFileType(files, 'missing3mf'), false);
});

test('version comparison checks content hashes, including changes at identical file sizes', () => {
  const file = (relativePath, sha256) => ({relativePath, sha256, sizeBytes: 10});
  const before = [file('a.stl', 'a'), file('b.stl', 'old'), file('c.3mf', 'same')];
  const after = [file('b.stl', 'new'), file('c.3mf', 'same'), file('d.obj', 'd')];
  assert.deepEqual(compareSnapshots(before, after), [
    {path: 'a.stl', kind: 'removed'}, {path: 'b.stl', kind: 'modified'}, {path: 'd.obj', kind: 'added'},
  ]);
});
