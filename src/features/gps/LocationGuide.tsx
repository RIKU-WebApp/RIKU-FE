import { useEffect, useState } from 'react';

type Access = PermissionState | 'unknown' | 'unsupported' | 'insecure';

// Reading a permission is optional. Never call getCurrentPosition on mount or
// await a preflight before watchPosition: keep it in the start button's click.
export default function LocationGuide() {
  const [access, setAccess] = useState<Access>('unknown');
  useEffect(() => {
    let disposed = false;
    let permission: PermissionStatus | undefined;
    const update = () => {
      if (!disposed && permission) setAccess(permission.state);
    };
    async function inspect() {
      if (!window.isSecureContext) return setAccess('insecure');
      try {
        if (!navigator.geolocation?.watchPosition) return setAccess('unsupported');
        const result = await navigator.permissions?.query({ name: 'geolocation' });
        if (disposed || !result) return;
        permission = result;
        update();
        result.addEventListener('change', update);
      } catch {
        // Some mobile browsers expose geolocation but not permission queries.
      }
    }
    void inspect();
    return () => {
      disposed = true;
      permission?.removeEventListener?.('change', update);
    };
  }, []);

  const copy: Record<Access, [string, string]> = {
    unknown: [
      '설치 없이 바로 달릴 수 있어요',
      '러닝 시작 후 위치 요청이 뜨면 정확한 위치를 허용해 주세요.',
    ],
    prompt: [
      '시작할 때 위치를 허용해 주세요',
      '별도 설치 없이 이 화면에서 거리와 페이스를 측정해요.',
    ],
    granted: ['위치 권한이 허용됐어요', '러닝 시작을 누르고 측정 중 표시가 뜨면 출발하세요.'],
    denied: [
      '위치 접근이 꺼져 있어요',
      '휴대폰의 위치 서비스와 브라우저의 사이트별 위치 권한을 확인해 주세요.',
    ],
    unsupported: [
      '이 화면에서 위치를 사용할 수 없어요',
      '주소를 복사해 Safari 또는 Chrome에서 열어 주세요.',
    ],
    insecure: ['보안 연결이 필요해요', 'HTTPS로 시작하는 라이쿠 주소를 열어 주세요.'],
  };
  return (
    <div role="status">
      <strong>{copy[access][0]}</strong>
      <p>{copy[access][1]}</p>
    </div>
  );
}
