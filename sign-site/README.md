# The signing page's own address

https://sign.qscapital.pages.dev is Cloudflare Pages, project `qscapital`, uploaded by hand. After a change to one of these files, upload all of them again, to the production site and to the branch `sign`:

| File here | Name there |
| --- | --- |
| sign.html | index.html |
| check.html | check.html |
| contract-docs.js | contract-docs.js |
| sign-site/preview.png | preview.png |
| vendor/jspdf.umd.min.js, vendor/sign-fonts.js, vendor/OFL.txt | the same |
| sign-site/_headers | _headers |

The backend (CT_PAGE in apps-script/CRM-backend-contracts.gs) and contracts.js hold the address.
