import { ProfileName } from '../../features/improvements/MemberProfile';
import React, { useState } from 'react';
import { FaCheckCircle } from 'react-icons/fa';
import { toggleAttendance, writeAttendance, type AttendanceEdits } from '@/shared/lib/attendance';
import { utcDate } from '../../features/improvements/shared';
import peopleimg from '@assets/people_darkgreen.svg';

interface User {
  userId: number;
  userName: string;
  userProfileImg?: string | null;
  status: 'ATTENDED' | 'PENDING' | 'ABSENT';
}

interface EditableAttendanceListProps {
  postId: string;
  runType: string;
  users: User[];
  edits: AttendanceEdits;
  setEdits: React.Dispatch<React.SetStateAction<AttendanceEdits>>;
  onUsersChange: (newUsers: User[]) => void;
  onSaveComplete?: () => void;
  canEdit?: boolean;
  postStatus?: string;
  postDate?: string;
  userRole?: string;
}

const EditableAttendanceList: React.FC<EditableAttendanceListProps> = ({
  postId,
  runType,
  users: savedUsers, edits, setEdits,
  onUsersChange,
  onSaveComplete,
  canEdit,
  postDate,
  postStatus,
  userRole,
}) => {
  const [editMode, setEditMode] = useState(false);

  const users = savedUsers.map((user): User => user.userId in edits
    ? { ...user, status: edits[user.userId] ? 'ATTENDED' : 'PENDING' } : user);
  const handleToggle = (userId: number) => {
    const member = savedUsers.find(user => user.userId === userId);
    if (member) setEdits(prev => toggleAttendance(prev, userId, member.status === 'ATTENDED'));
  };

  const handleSave = async () => {
    try {
      await writeAttendance('/run/' + runType + '/post/' + postId, edits, postStatus === 'CLOSED' ? 'correct' : 'save');
      onUsersChange(users);
      setEdits({});
      setEditMode(false);
      onSaveComplete?.();
      alert('명단이 저장되었습니다.');
    } catch { alert('명단 저장에 실패했습니다.'); }
  };

  return (
    <div data-no-swipe={editMode || undefined} className="flex w-full max-w-[375px] flex-col p-5 gap-3">
      {/* 상단 통계 & 버튼 */}
      <div className="flex justify-between items-center">
        <div className="flex items-center gap-1">
          <img src={peopleimg} alt="체크 아이콘" className="w-[24px] h-[17px]" />
          <span className="text-[16px] font-semibold">
            <span className="text-kuDarkGreen">
              {users.filter((u) => u.status === 'ATTENDED').length}
            </span>{' '}
            / {users.length}
          </span>
        </div>
        {canEdit && (
          <button
            onClick={() => {
              if (!editMode) {
                // 상태 제약: ADMIN은 예외
                if (postStatus === 'CLOSED' || postStatus === 'CANCELED') {
                  if (userRole !== 'ADMIN') {
                    alert('출석이 종료되어 명단 수정이 불가능합니다.');
                    return;
                  }
                }
                // 시간 제약: ADMIN은 예외
                if (postDate) {
                  const now = new Date();
                  const kst = utcDate(postDate);
                  if (now < kst) {
                    alert('참가자의 출석 여부는 집합 시간부터 수정할 수 있습니다.');
                    return;
                  }
                }
              }
              if (editMode) {
                // editMode가 true면 명단 저장
                handleSave();
              } else {
                setEditMode(true); // editMode가 false면 명단 수정
              }
            }}
            className={`text-[12px] w-[72px] h-[24px] font-semibold rounded-[10px] ${
              editMode ? 'bg-kuDarkGreen text-white' : 'bg-kuLightGray text-kuDarkGray'
            }`}
          >
            {editMode ? '명단 저장' : '명단 수정'}
          </button>
        )}
      </div>

      {/* 유저 목록 */}
      {users.map((user, index) => {
        const isAttended = user.status === 'ATTENDED';
        const background =
          user.status === 'ATTENDED'
            ? 'bg-[#F0F4DD]' // 참석
            : user.status === 'ABSENT'
              ? 'bg-[#ECEBE4]'
              : 'bg-[#F0F4DD]'; // 대기
        return (
          <div
            key={user.userId}
            className={`flex items-center gap-3 w-full max-w-[335px] h-[56px] px-4 py-2.5 rounded-lg ${background}`}
          >
            {/* 순서 */}
            <div className="w-5 text-center text-gray-500 font-semibold">{index + 1}</div>

            <div className="flex min-w-0 flex-1 items-center gap-2 text-left"><ProfileName photo={{ url: user.userProfileImg, size: 40 }} userId={user.userId} name={user.userName} editing={editMode} /></div>

            {/* 상태 표시 or 토글 */}
            {editMode ? (
              <div className="cursor-pointer" onClick={() => handleToggle(user.userId)}>
                {isAttended ? (
                  <FaCheckCircle size={24} color="#4CAF50" />
                ) : (
                  <div className="w-[24px] h-[24px] border border-kuDarkGreen rounded-full"></div>
                )}
              </div>
            ) : isAttended ? (
              <FaCheckCircle size={24} color="#4CAF50" />
            ) : null}
          </div>
        );
      })}
    </div>
  );
};

export default EditableAttendanceList;
