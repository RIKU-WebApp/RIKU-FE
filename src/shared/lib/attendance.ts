import customAxios from './customAxios';

export type AttendanceEdits = Record<number, boolean>;

export function toggleAttendance(edits: AttendanceEdits, id: number, attended: boolean): AttendanceEdits {
  const next = { ...edits };
  if (id in next) delete next[id];
  else next[id] = !attended;
  return next;
}

export async function writeAttendance(base: string, edits: AttendanceEdits, action: 'save' | 'correct' | 'close') {
  const changes = Object.entries(edits).map(([userId, isAttend]) => ({ userId: Number(userId), isAttend, previouslyAttended: !isAttend }));
  if (!changes.length && action !== 'close') return;
  const path = action === 'close' ? (changes.length ? 'close-with-attendance' : 'close')
    : action === 'correct' ? 'fix-attendance' : 'manual-attendance';
  const { data } = await customAxios.patch(base + '/' + path, path === 'close' ? {} : changes);
  if (data?.isSuccess !== true) throw new Error(data?.responseMessage || '출석 처리에 실패했습니다.');
}
