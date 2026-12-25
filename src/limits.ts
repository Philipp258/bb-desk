/** What the user writes, in any field: a longer text is refused with the reason and stays in the field, never cut. */
export const MAX_WRITTEN = 200_000;
/** Short lines: a title, a topic, the note on closing a task. */
export const MAX_TITLE = 200;
export const MAX_TOPIC = 80;
export const MAX_CLOSE_NOTE = 1000;
/** Only against nonsense at the door: a refusal there has no words the user can read, so the real limits are checked behind it. */
export const DOOR = 5_000_000;
