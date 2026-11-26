import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


class ImageBoundsTests(unittest.TestCase):
    def test_bounds_match_pixel_reference(self):
        from PIL import Image
        spec = importlib.util.spec_from_file_location("outputs", ROOT / "tools/save_pet_action_outputs.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        image = Image.new("RGBA", (10, 10), (0, 255, 0, 255))
        self.assertIsNone(module.bbox_non_bg(image))
        image.putpixel((2, 3), (255, 0, 0, 255))
        image.putpixel((8, 7), (0, 0, 255, 255))
        image.putpixel((9, 9), (255, 0, 0, 0))
        self.assertEqual(module.bbox_non_bg(image), (2, 3, 9, 8))


if __name__ == "__main__":
    unittest.main()
