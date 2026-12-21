# Security

## Reporting a problem

Please do not open a public issue for a security problem.

Use GitHub's private report form: on this repository, open the **Security** tab and choose **Report a vulnerability**. Only the maintainers can see the report.

Please include:

- which package and version,
- what an attacker could do,
- the smallest example that shows it.

We aim to answer within 7 days and to tell you what we plan to do.

## Supported versions

Fixes are made on the newest released version of each package.

## What these libraries do and do not do

- They run entirely in your page or your Python process. They make no network requests and store nothing.
- `@quantqbit/chart` writes titles, labels and tooltip text with `textContent`, never as HTML. A symbol name or label that comes from a server cannot run as markup.
- Keyboard shortcuts in the chart are off by default and act only while the chart has focus.
- The libraries do not validate that your price data is correct or complete.
