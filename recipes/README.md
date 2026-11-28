# Recipes

The source of the recipes. One folder for each recipe, at the same path as its page: `recipes/approvals/push-approval/` is described by `site/catalog/recipes/approvals/push-approval.mdx`.

No recipe is in this folder yet. Several have working code in other LumoAuth repositories: their pages have the status `draft` and say where the code is. Moving that code here is the first step.

## What every recipe folder holds

```
recipes/<area>/<name>/
├── README.md          what must exist in LumoAuth, and how to run each language
├── .env.example
├── js/                one folder for each language that the page has a tab for
├── python/
└── go/
```

## Rules

- A few files for each language. A recipe that needs more is an application.
- Every language does the same steps, in the same order, with the same output.
- The code on the page is the code in the folder: the page imports the file as text, it does not hold a copy.
- A recipe prints what happened, so that "Check the result" on the page can refer to it.
