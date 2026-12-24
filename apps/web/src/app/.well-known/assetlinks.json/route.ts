// Digital Asset Links for the EduLearn Android app. Mobile Wallet Adapter
// wallets fetch this to verify the app's identity (https://edulearn.fun).
// A route rather than a file in public/: the verifier accepts only an exact
// "application/json" Content-Type, and public/ adds "; charset=UTF-8".
export const dynamic = 'force-static'

const statements = [
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.edulearnv2.app',
      // SHA-256 of the EAS-managed release signing certificate.
      sha256_cert_fingerprints: [
        '3A:B1:38:93:4A:5C:C7:15:11:0D:F6:CF:37:54:1F:E8:2A:7E:7C:7D:9B:D2:C8:36:C0:A6:EA:AA:52:5E:3B:BC',
      ],
    },
  },
]

export function GET() {
  return new Response(JSON.stringify(statements), {
    headers: { 'Content-Type': 'application/json' },
  })
}
