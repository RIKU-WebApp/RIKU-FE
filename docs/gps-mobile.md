# RIKU GPS 모바일 개발 안내

## 두 빌드를 구분하는 방법

- [공개 설치 페이지](https://riku-webapp.github.io/RIKU-DEV/install/)의 Android 앱은 회원 서버에 접근하지 않는 독립 시험판이다. 러닝과 위치 기록은 이 앱 안에서만 볼 수 있다. 공개 웹 시험판의 브라우저 저장소도 별개다.
- 회원 개발판은 기존 React 앱을 포함한다. 러닝을 기기에 저장한 뒤 본인이 **계정에 저장**을 눌러 전송 범위에 동의하면 웹으로 사본을 보낼 수 있다. 같은 계정으로 마이페이지에서 **내 GPS 러닝 기록 → 계정 기록 보기**를 연다. 기기와 계정의 삭제 버튼도 분리했다.
- 회원용 웹에서는 `VITE_GPS_SYNC=true`로 계정 사본 메뉴를 켠다. 연결할 서버의 GPS API와 허용 출처를 먼저 확인한다. `VITE_GPS_INSTALL=true`는 독립 시험판 설치 링크를 표시한다. 두 옵션 모두 기본값은 꺼짐이다.

## 측정과 복구

1. 설치형 앱에서 러닝 시작을 눌러야 위치 권한을 요청한다. Android는 위치 포그라운드 서비스와 알림을 사용한다. iOS는 Core Location의 위치 백그라운드 모드를 사용한다. 앱 강제 종료, 권한 철회, 시스템 절전 상태에서는 기록이 중단될 수 있다.
2. 매번 시작한 구간을 Android의 백업 제외 SQLite 또는 iOS의 백업 제외 앱 파일에 기록한다. 위치와 회원 식별자는 외부 로그에 출력하지 않는다. 첫 위치 대기 한도는 60초, 연속 수집 한도는 한 구간당 12시간이다.
3. 화면이 보일 때만 앱이 구간 데이터를 256개씩 읽고 기존 거리 계산기를 실행한다. 가려진 화면에서 JavaScript 타이머가 멈춰도 위치 시각으로 복원한다. 웹 브라우저는 화면 이탈 시 일시정지한다.
4. 일시정지 또는 중단 시 마지막 위치까지 읽는다. 기기 내 IndexedDB 저장이 성공한 뒤에만 임시 구간을 지운다. 강제 종료 후에는 남아 있는 기록을 복구하며 자동으로 위치 수집을 다시 시작하지 않는다. 회원 변경 시 다른 사용자가 이전 경로를 읽지 못하도록 서버 주소와 회원 ID를 묶어 구분한다.
5. 멈춘 구간과 신호가 비는 구간은 이어 붙이지 않는다. 실제 달리기에서 위치 오차, 수신 간격과 기종별 절전 정책의 영향을 받는다. 지도 배경을 켜면 OpenStreetMap에 IP 주소와 타일 영역이 전달된다.

## 재현

Node 22와 npm에서 `npm ci --legacy-peer-deps`를 실행한다. 웹을 빌드한 뒤 모바일 앱을 다시 빌드할 때는 항상 맞는 대상의 동기화 명령을 먼저 실행한다. 서명 키, 비밀번호, 토큰, 실사용자의 위치 파일은 저장소에 넣지 않는다.

### 독립 시험판

```sh
npm run mobile:field
cd android
./gradlew :app:assembleRelease
```

Android SDK 36과 JDK 21을 사용한다. Windows에서는 gradlew.bat를 사용한다. 공개 파일은 디버그 서명으로 배포하지 않는다. Windows용 scripts/sign-field.ps1은 회원 빌드를 검사해 거부하고, 개발 전용 키와 Windows DPAPI를 사용한다. 초기 설치와 업데이트는 같은 인증서가 필요하다. 이 키는 운영 서명과 분리한다. 다른 환경으로 이관하기 전 키와 암호를 별도로 안전하게 백업한다. APK 서명과 해시, 실제 다운로드 결과를 확인하고 다음 버전의 versionCode를 높인다.

### 회원용

```sh
VITE_API_BASE_URL=https://your-development-api.example npm run mobile:member
```

HTTPS 개발 API를 지정한다. Android 에뮬레이터에서만 디버그 빌드와 `adb reverse tcp:18089 tcp:18089`를 사용해 `http://localhost:18089`로 연결할 수 있다. 공개용 앱에는 테스트 계정이나 개발 서버 주소를 넣지 않는다. Android에서는 독립판과 회원판의 패키지 ID를 분리한다. iOS는 App ID와 인증서를 실제 Apple 개발팀에 맞게 별도 구성한다.

### iOS

macOS에서 대상 빌드의 cap sync 이후 `node --test ios/Tests/gps.test.mjs`를 실행한다. Xcode에서 ios/App/App.xcodeproj를 열어 팀과 고유한 Bundle ID, Signing, Background Modes의 Location updates, 위치 사용 목적 문구를 확인한다. 실제 iPhone에서 앱 사용 중 정확한 위치를 허용하고 잠금, 복귀, 절전, 종료 및 재실행을 시험한다. 배포는 등록 기기용 Ad Hoc 서명이나 TestFlight를 이용한다. 국내 iPhone에서 APK나 임의의 IPA를 웹에서 받아 설치할 수 있다고 안내하지 않는다.

## 테스트

- `npm test`와 `node --test ios/Tests/gps.test.mjs`로 웹과 복구 로직, iOS 파일 구성을 확인한다. Swift 실행 검사는 macOS가 필요하다.
- `node scripts/android-gps-smoke.mjs`로 전용 Android 35 가상 기기에서 화면 꺼짐, 위치 이동, 복귀, 일시정지, 저장과 삭제를 확인한다. 개인 휴대폰에 실행하지 않는다.
- `node tests/gps-sync.e2e.mjs`는 로컬 4175 웹과 18089 Spring H2를 사용한다. 임시 계정을 GPS_TEST_ID와 GPS_TEST_PASSWORD에, WebKit 경로를 GPS_BROWSER_PATH에 넣는다. verify-device 인수를 붙이면 이미 앱에서 동의하여 저장한 기록을 조회만 한다.
- `node tests/gps-install.e2e.mjs public`은 배포된 설치 안내와 실제 APK 다운로드를 확인한다. DEV_SITE로 시험 저장소의 docs 경로를 지정하고 GPS_BROWSER_PATH를 설정한다.
