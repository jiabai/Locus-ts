import assert from 'node:assert/strict';
import {units} from './metrics.mjs';

/** 校验独立参考的来历、样本对应关系和逐段标注，供推理门禁与无模型检查共用。 */
export function validateReference(reference, manifest, policy) {
  assert.ok(typeof reference.source === 'string' && reference.source.trim(), '独立参考缺少来源');
  assert.deepEqual(reference.asr_config, {language: 'Chinese', textnorm: 'withitn', dither: policy.dither},
    '独立参考的推理参数与门禁不一致');
  assert.deepEqual(Object.keys(reference.cases).sort(), manifest.fixtures.map((f) => f.id).sort(),
    '独立参考必须覆盖清单里的全部样本');

  for (const fixture of manifest.fixtures) {
    const expected = reference.cases[fixture.id];
    assert.equal(expected.wav_sha256, fixture.sha256, fixture.id + ' 绑定了不同的 WAV');
    assert.equal(expected.sample_count, fixture.sampleCount, fixture.id + ' 样本数不符');
    assert.equal(expected.empty === true, fixture.source === null, fixture.id + ' 空转写标记不符');
    if (expected.empty === true) {
      assert.ok(!expected.text && !expected.segments?.length && !expected.segment_texts?.length,
        fixture.id + ' 静音参考包含文字或分段');
      continue;
    }
    assert.ok(Array.isArray(expected.segments) && expected.segments.length > 0, fixture.id + ' 缺少分段');
    assert.ok(Array.isArray(expected.segment_texts) && expected.segment_texts.length === expected.segments.length,
      fixture.id + ' 分段与文字数量不符');
    assert.ok(expected.segment_texts.every((text) => typeof text === 'string' && text.trim()),
      fixture.id + ' 含空白分段');
    assert.equal(expected.text, expected.segment_texts.join(' '), fixture.id + ' 全文与分段文字不符');
    assert.ok(units(expected.text).length > 0, fixture.id + ' 缺少可计入 CER 的文字');
    const durationMs = fixture.sampleCount * 1000 / manifest.sampleRate;
    let previousEnd = 0;
    for (const segment of expected.segments) {
      assert.ok(Array.isArray(segment) && segment.length === 2 && segment.every(Number.isInteger),
        fixture.id + ' 分段必须使用整数毫秒');
      const [start, end] = segment;
      assert.ok(start >= previousEnd && start < end && end <= durationMs, fixture.id + ' 分段重叠或越界');
      previousEnd = end;
    }
  }
}
