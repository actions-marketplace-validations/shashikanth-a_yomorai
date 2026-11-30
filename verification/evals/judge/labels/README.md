# Human labels for judge calibration

One file per labeller, `<labeller>.jsonl`, one JSON object per line:

```json
{"item": "intended-visual:F-001:explanation", "rubric": "rubric-v1", "criterion": "faithfulness", "score": 2, "labeller": "maintainer-a", "labelledAt": "2026-12-01"}
```

- `item` names the judged text: `<variant>:<finding id>:<field>` (`explanation`, `recommendedAction` or `visualDescription`).
- `score` uses the rubric's scale (0, 1, 2).
- Two maintainers label the same items independently. Their consensus (items where they agree, or a third
  labeller's decision) is compared with the judge; a criterion is used once Cohen's kappa reaches 0.6.

There are no labels yet, so every criterion is uncalibrated and no judge score gates anything.
