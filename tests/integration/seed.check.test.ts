import { beforeAll, describe, expect, it } from 'vitest';
import { seedWorld, signedInClient, STUDENT_PASSWORD, type SeededWorld } from './seed';
import { stackIsUp } from './stack';

describe('local stack seeding', () => {
  let world: SeededWorld;

  beforeAll(async () => {
    expect(await stackIsUp(), 'local stack must be running: bash scripts/local-stack.sh up').toBe(true);
    world = await seedWorld();
  });

  it('creates the three accounts with profiles from the handle_new_user trigger', async () => {
    const client = await signedInClient(world.studentEmail, STUDENT_PASSWORD);
    const { data } = await client.from('profiles').select('*').eq('id', world.studentId).single();
    expect(data?.full_name).toBe('Ananya Rao');
    expect(data?.role).toBe('student');
  });

  it("seeds the student's six tasks for today", async () => {
    const client = await signedInClient(world.studentEmail, STUDENT_PASSWORD);
    const { data } = await client.from('tasks').select('*').eq('task_date', world.today);
    expect(data).toHaveLength(6);
  });
});
