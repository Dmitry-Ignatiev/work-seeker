import { describe, expect, it } from 'vitest';
import { todayInstructions } from '@/server/ai/assistant/prompt';

describe('todayInstructions', () => {
  it("gives the date in Israel, which is already tomorrow late in the server's evening", () => {
    expect(todayInstructions(new Date('2026-12-22T23:30:00Z'))).toContain("Today's date is 2026-12-23.");
  });
});
