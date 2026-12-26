import { describe, expect, it } from 'vitest';
import { asksForCalendarEvents, asksForEventAlert, clarification, numericDateConstraint } from '../chat-clarification.js';
import { proposalTool } from '../chat-proposal.js';
import { prepareAutomationChat } from '../prepare-chat.js';

// Live run, 2026-12-23 (`scripts/drives/chat-week-live.mjs`): "I work nights every other week … add the shifts to my
// calendar" got "I can check once, daily or weekly … What should I check?" in 2 of 2, and the model never had the
// calendar tool. A private check cannot run every other week. A calendar event can.
const create = { recipe_slug: 'calendar.create' };
const kept = (owner: string, family: 'tasks' | 'mail' | 'event' = 'tasks') => {
  const prepared = prepareAutomationChat({ family, tools: [proposalTool, create], owner, currentMessage: owner, zone: 'UTC', at: 0 });
  return prepared === undefined || prepared.tools.some((tool) => tool.recipe_slug === create.recipe_slug);
};

describe('an ask to put a week on the calendar', () => {
  it.each([
    'I work nights at the hospital every other week, Monday to Thursday from 22:00 to 06:00, until 30 April 2027. Add the shifts to my calendar.',
    'Put a standup on my calendar every two weeks on Monday from 9:00 to 9:15 until June.',
    'Every 2 weeks I have a 1:1 with Ana on Wednesday at 15.30 for half an hour. Put it in my calendar until the end of March.',
    'Create a calendar event every other week on Friday 10:00 to 11:00 for the team review.',
    'My weekly timetable: Mon 9-10 Maths, Tue 11-12 History. Please import it to my calendar, term ends 2 April.',
    'Here is my timetable, put it in my calendar please.\n9-10 | Maths | Physics\n10-11 | English | Art',
    'Añade mi horario a mi calendario: lunes 9-10 Matemáticas, martes 11-12 Historia.',
    'Ajoute mes cours à mon agenda : lundi 9-10 maths.',
    'Trag meinen Stundenplan in den Kalender ein: Montag 9-10 Mathe.',
    '把我的课表加到日历：周一 9-10 数学。',
    'カレンダーに追加して：月曜 9-10 数学。',
    'Add a budget meeting to my calendar on the first Monday of every month at 10:00 for an hour, until December 2027.',
    'Put the invoice run on my calendar on the 15th of each month, all day, until the end of 2027.',
    'Schedule a review every quarter on the last Friday at 16:00 to 17:00 in my calendar until 2028.',
    'Add book club to my calendar every other month on the third Tuesday, 19:00 to 21:00, until June 2028.',
    'Pon en mi calendario una reunión el primer lunes de cada mes de 10 a 11 hasta diciembre de 2027.',
  ])('goes to the calendar tool: %s', (owner) => {
    expect(asksForCalendarEvents(owner)).toBe(true);
    expect(clarification(owner, 'tasks')).toBeUndefined();
    expect(kept(owner)).toBe(true);
  });

  it.each([
    'Remind me 15 minutes before each of my maths classes.',
    'remind me an hour before the dentist',
    'Can you remind me 2 hours before my chemistry lab on 14 January 2027?',
    'Recuérdame 10 minutos antes de cada clase de historia.',
    '每节数学课前15分钟提醒我。',
    '历史课前十分钟提醒我。',
    '数学の授業の10分前にリマインドして。',
  ])('leaves an alert before an event to the event: %s', (owner) => {
    expect(asksForEventAlert(owner)).toBe(true);
    expect(clarification(owner, 'tasks')).toBeUndefined();
    expect(kept(owner)).toBe(true);
  });

  it('still asks what a reminder should say and when', () => {
    for (const owner of ['Remind me to call the plumber.', 'Remind me before the rent is due.', 'Remind me a day before the invoice is due.',
      'Recuérdame llamar a Ana.', 'Remind me to say "leave ten minutes before the bell".']) {
      expect(clarification(owner, 'tasks')?.question, owner).toMatch(/What should it say, and when should it appear/);
    }
    // A message to somebody else is no alert of the owner's.
    expect(clarification('Remind Ana two hours before the meeting.', 'tasks')?.question).toMatch(/a message for someone else/);
  });

  it('still asks which day a short date means', () => {
    for (const owner of [
      'Dentist 3/4 at 10:00, add it to my calendar.',
      'Add my classes to my calendar: Maths Monday 9:00 to 10:00 until 2-4.',
      'Add the review 9-10-2027 to my calendar.',
    ]) {
      expect(numericDateConstraint(owner), owner).toBe('ambiguous');
      expect(clarification(owner, 'tasks')?.question, owner).toMatch(/which (?:date|month)/i);
    }
  });

  it('leaves a check, a reminder and a quoted instruction as they were', () => {
    for (const owner of [
      'Check every three weeks.',
      'Look over my open tasks every other week.',
      'Remind me every other week to add my shifts to my calendar.',
      'What happens if I say "add my shifts to my calendar" every two weeks?',
    ]) {
      expect(asksForCalendarEvents(owner), owner).toBe(false);
      expect(clarification(owner, 'tasks')?.question, owner).toMatch(/once, daily or weekly/);
    }
    expect(numericDateConstraint('Check my open tasks on Monday 9-10.')).toBe('ambiguous');
  });
});
