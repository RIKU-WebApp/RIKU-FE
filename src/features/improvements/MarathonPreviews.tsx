import { LockKeyhole } from 'lucide-react';

function DistanceDial({ half }: { half: boolean }) {
  return (
    <>
      <path d="M28 39h5.5M23 44h10.5M28 49h5.5 M72 39h-5.5M77 44H66.5M72 49h-5.5" />
      <circle cx="50" cy="44" r="12" />
      <path
        fill="currentColor"
        stroke="none"
        d={half ? 'M50 35a9 9 0 0 1 0 18Z' : 'M50 35a9 9 0 0 1 9 9h-9Z'}
      />
    </>
  );
}

const races = [
  {
    name: '첫 5km 완주',
    mark: '5K',
    icon: (
      <g transform="rotate(-11 51 46)">
        <path d="M23 37h10m-13 6h9m-3 6h3 M33 52l-.5-13q8 6 14-4l3-2 10 11 11 3q6 2 5 8l-17 2Z M33 47l26 5 16-1 M50 40l4-2m0 6 4-2" />
      </g>
    ),
  },
  {
    name: '첫 10km 완주',
    mark: '10K',
    icon: (
      <path d="M42 34l-2-2m20 2 2-2M48 30h6m-3 0v3M40 45a11.5 11.5 0 1 1 23 0 11.5 11.5 0 1 1-23 0Z M31 40h6M26 45h10M31 50h6 M51.5 45l5-5" />
    ),
  },
  { name: '첫 쿼터 완주', mark: 'QUARTER', icon: <DistanceDial half={false} /> },
  { name: '첫 하프 완주', mark: 'HALF', icon: <DistanceDial half /> },
  {
    name: '첫 풀코스 완주',
    mark: '42.195',
    icon: (
      <g transform="rotate(8 50 44)">
        <path d="M31 57V33q9.5-4 19 0t19 0v17q-9.5 4-19 0t-19 0Z M27 57h10" />
        <path
          fill="currentColor"
          stroke="none"
          d="M31 33q4.75-2 9.5-2v8.5q-4.75 0-9.5 2ZM50 33q4.75 2 9.5 2v8.5q-4.75 0-9.5-2ZM40.5 39.5q4.75 0 9.5 2V50q-4.75-2-9.5-2ZM59.5 43.5q4.75 0 9.5-2V50q-4.75 2-9.5 2Z"
        />
      </g>
    ),
  },
];

// Visual placeholders only. Keep these out of the earned collection and the profile editor.
export function MarathonPreviews() {
  return (
    <>
      {races.map(({ name, mark, icon }) => (
        <div key={mark} className="patch-tile locked">
          <svg className="patch-art pending-outline" viewBox="0 0 100 102" aria-hidden="true">
            <g
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path
                d="M8 50A42 42 0 0 1 92 50V78Q92 88 82 88H18Q8 88 8 78Z"
                strokeDasharray="5 4"
              />
              {icon}
            </g>
            <text
              x="50"
              y="72"
              textAnchor="middle"
              fontWeight="800"
              fontFamily="Arial, sans-serif"
              fontSize={mark === 'QUARTER' ? 11 : 14}
              fill="currentColor"
            >
              {mark}
            </text>
          </svg>
          <strong>{name}</strong>
          <small>
            <LockKeyhole size={11} /> 준비 중
          </small>
        </div>
      ))}
    </>
  );
}
