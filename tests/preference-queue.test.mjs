import test from 'node:test';
import {createPreferenceQueue} from '../public/preference-queue.js';
import {runPreferenceQueueChecks} from './preference-queue.checks.mjs';
test('preference queue ordering, undo and recovery', async () => { await runPreferenceQueueChecks(createPreferenceQueue); });
