"""Offline tests. No runtime, game data or save files are needed."""

import json
from pathlib import Path
import tempfile
import unittest

from cfn531 import detect, epoch, local, parse
from results import metrics


class PerformanceTests(unittest.TestCase):
    def test_host_sample_eligibility(self):
        record = dict(
            sourceScene=3,
            connectionGeneration=1,
            connected=True,
            paused=False,
            foreground=True,
            surfaceGate=True,
        )
        frames = [
            dict(record, unixMs=i * 1000, hostFrameOrdinal=8 * i, local=str(i), sourceSampleSequence=i)
            for i in range(4)
        ]
        self.assertEqual(detect(frames)[0]["hostHz"], 8)
        self.assertEqual(detect(frames[:3]), [])
        for key, value in [
            ("sourceScene", 7),
            ("connectionGeneration", 5),
            ("paused", True),
            ("foreground", False),
            ("surfaceGate", False),
            ("connected", False),
            ("unixMs", 2200),
            ("hostFrameOrdinal", None),
            ("hostFrameOrdinal", 30),
        ]:
            with self.subTest(key=key):
                modified = [row.copy() for row in frames]
                modified[1][key] = value
                self.assertEqual(detect(modified), [])

    def test_weighted_rate_and_boundary_windows(self):
        def sample(end, ms, n):
            return dict(
                unixMs=end,
                ms=ms,
                frames=n,
                fps=n * 1000 / ms,
                quality="HIGH",
                longFrames=0,
                maxMs=78,
                gate="ready",
            )

        windows = [sample(500, 500, 1), sample(1100, 500, 15), sample(2100, 1000, 15)]
        self.assertIsNone(metrics(windows, [], 200, 300))
        result = metrics(windows, [], 200, 2100)
        self.assertEqual((result["fps"], result["lowest"], result["windows"]), (20, 15, 2))
        self.assertFalse(result["presentationAdvanced"])

    def test_mismatched_start_keeps_render_unknown(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp)
            zero = "2026-12-21T08:30:00+00:00"
            session = src / "session.jsonl"
            session.write_text(
                json.dumps(dict(event="session_start", utc=zero))
                + "\n"
                + json.dumps(dict(event="session_end", utc="2026-12-21T08:30:10+00:00")),
                encoding="utf-8",
            )
            trace = src / "launcher.log"
            window = f"{local(epoch(zero) + 5500)} event=render_sample scene=1 seq=1 ms=500 frames=10 fps=20.0 maxMs=60 longFrames=0"
            for i, offset in enumerate([4800, 100]):
                trace.write_text(
                    f"{local(epoch(zero) + offset)} [Guardian] Early file log ready\n{window}\n",
                    encoding="utf-8",
                )
                result = parse(session, [trace], None, src / str(i))
                self.assertEqual(result["observedWindows"], i)
                self.assertEqual(result["logStartMatched"], i == 1)


if __name__ == "__main__":
    unittest.main()
