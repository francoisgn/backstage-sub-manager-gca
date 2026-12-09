import {
  cleanFreeText,
  directoryCheckBodySchema,
  escalateBodySchema,
  renewBodySchema,
  validateAnswers,
} from './schemas';

describe('request schemas (spec §4.3, §9.2)', () => {
  it('accepts a directory check body and defaults the answers', () => {
    expect(
      directoryCheckBodySchema.parse({ trainingAck: true, duration: '3M' }),
    ).toEqual({ trainingAck: true, duration: '3M', answers: {} });
    expect(directoryCheckBodySchema.safeParse({ duration: 1 }).success).toBe(
      false,
    );
  });

  // oracle: internal/service/request.go:226-261
  it('requires an escalation reason of 10 to 1000 characters once cleaned', () => {
    const ok = { orgUnit: 'Unit A', project: 'Project B' };
    const blank = escalateBodySchema.safeParse({ ...ok, reason: '   \n ' });
    expect(blank.success).toBe(false);
    expect(blank.error?.issues[0].path).toEqual(['reason']);
    expect(
      escalateBodySchema.safeParse({ ...ok, reason: 'too short' }).success,
    ).toBe(false);
    expect(
      escalateBodySchema.safeParse({ ...ok, reason: 'x'.repeat(1001) }).success,
    ).toBe(false);
    expect(
      escalateBodySchema.parse({
        ...ok,
        reason: '  I need it\u0007 for work \r\n',
      }).reason,
    ).toBe('I need it for work');
    expect(
      escalateBodySchema
        .safeParse({ reason: 'long enough reason' })
        .error?.issues.map(i => i.path[0]),
    ).toEqual(['orgUnit', 'project']);
  });

  it('cleans free text: line endings normalised, controls dropped, trimmed', () => {
    expect(cleanFreeText(' a\r\nb\u0000c\t ')).toBe('a\nbc');
  });

  it('renew takes an optional duration', () => {
    expect(renewBodySchema.parse({})).toEqual({});
    expect(renewBodySchema.parse({ duration: '1M' })).toEqual({
      duration: '1M',
    });
  });
});

describe('validateAnswers (spec §10 questions)', () => {
  const questions = [
    {
      id: 'ide',
      label: 'IDE',
      type: 'select' as const,
      required: true,
      options: ['VS Code', 'Other'],
    },
    {
      id: 'project',
      label: 'Project',
      type: 'text' as const,
      required: true,
      maxLength: 5,
    },
    {
      id: 'why',
      label: 'Why',
      type: 'textarea' as const,
      required: false,
      minLength: 3,
    },
  ];
  it('keeps only the configured questions, trimmed', () => {
    expect(
      validateAnswers(questions, {
        ide: 'VS Code',
        project: ' abc ',
        extra: 'x',
      }),
    ).toEqual({ answers: { ide: 'VS Code', project: 'abc' } });
  });
  it('names the first failing question', () => {
    expect(
      validateAnswers(questions, { ide: 'Vim', project: 'a' }).error,
    ).toMatch(/IDE/);
    expect(validateAnswers(questions, { ide: 'Other' }).error).toMatch(
      /Project.*required/,
    );
    expect(
      validateAnswers(questions, { ide: 'Other', project: 'abcdef' }).error,
    ).toMatch(/Project/);
    expect(
      validateAnswers(questions, { ide: 'Other', project: 'a', why: 'no' })
        .error,
    ).toMatch(/Why/);
  });
});
