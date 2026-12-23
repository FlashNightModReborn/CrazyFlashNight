"""Independent tiny source trees: reward safety and explicit product policy differ."""
import contextlib
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('stage_information', Path(__file__).with_name('check-stage-information.py'))
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


class RewardBoundaries(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old_root = checker.ROOT
        checker.ROOT = Path(self.tmp.name)
        self.catalog()
        for stage in checker.KEY_STAGES:
            self.stage(stage, '方舟秘钥', 1)

    def tearDown(self):
        checker.ROOT = self.old_root
        self.tmp.cleanup()

    def write(self, file, text):
        dest = checker.ROOT / file
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text, encoding='utf-8')

    def catalog(self, cap=1):
        self.write('data/items/收集品_情报.xml', '<root>'
                   f'<item><name>方舟秘钥</name><use>情报</use><maxvalue>{cap}</maxvalue><price>17</price></item>'
                   '<item><name>作者新情报</name><use>情报</use><maxvalue>9</maxvalue><price>23</price></item></root>')

    def stage(self, file, name, quantity, copies=1):
        reward = f'<Reward><Name>{name}</Name><QuantityMax>{quantity}</QuantityMax></Reward>'
        self.write(file, '<GameStage><Rewards>' + reward * copies + '</Rewards></GameStage>')

    def run_check(self):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = checker.main()
        return code, out.getvalue(), err.getvalue()

    def test_new_content_and_legal_quantity_change_pass(self):
        self.stage('data/stages/作者/新关卡.xml', '作者新情报', 2)
        self.assertEqual(self.run_check()[0], 0)
        self.stage('data/stages/作者/新关卡.xml', '作者新情报', 9)
        self.assertEqual(self.run_check()[0], 0)

    def test_real_excess_is_still_an_error_with_location(self):
        self.stage('data/stages/作者/新关卡.xml', '作者新情报', 10)
        code, _, err = self.run_check()
        self.assertEqual(code, 1)
        self.assertIn('REWARD_EXCESS: data/stages/作者/新关卡.xml :: 作者新情报', err)
        self.assertIn('excess=1', err)
        self.assertNotIn('ARK_KEY_PRODUCT_BASELINE', err)

    def test_cap_two_is_a_product_decision_not_false_excess(self):
        self.catalog(cap=2)
        code, _, err = self.run_check()
        self.assertEqual(code, 1)
        self.assertEqual(err.count('ARK_KEY_PRODUCT_BASELINE'), 2)
        self.assertNotIn('REWARD_EXCESS', err)
        self.assertIn('actual=[(1, 2)]', err)

    def test_missing_and_duplicate_required_rewards_are_rejected(self):
        stage = sorted(checker.KEY_STAGES)[0]
        for copies in (0, 2):
            self.stage(stage, '方舟秘钥', 1, copies)
            code, _, err = self.run_check()
            self.assertEqual(code, 1)
            self.assertIn('ARK_KEY_PRODUCT_BASELINE', err)
            self.assertIn(stage, err)


if __name__ == '__main__':
    unittest.main()
