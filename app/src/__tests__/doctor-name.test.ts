import { doctorName } from '@/lib/format';

// QA23-F1: the profile header never shows a doubled "Dr." prefix; ordinary names still get one.
describe('doctorName', () => {
  it.each([
    ['Dr. Sharma', 'Dr. Sharma'],
    ['Dr.Sharma', 'Dr.Sharma'],
    ['Dr Sharma', 'Dr Sharma'],
    ['dr. x', 'dr. x'],
    ['DR. X', 'DR. X'],
    ['Dr.  A. K. Sharma', 'Dr.  A. K. Sharma'],
    ['  Dr. Asha', 'Dr. Asha'],
    ['Dr', 'Dr'],
  ])('keeps an existing prefix: %j', (input, want) => expect(doctorName(input)).toBe(want));

  it.each([
    ['Sharma', 'Dr. Sharma'],
    ['Drishti Rao', 'Dr. Drishti Rao'],
    ['Draupadi', 'Dr. Draupadi'],
    ['Andrew', 'Dr. Andrew'],
    ['सूर्य प्रकाश', 'Dr. सूर्य प्रकाश'],
    ['রবীন্দ্রনাথ ঠাকুর', 'Dr. রবীন্দ্রনাথ ঠাকুর'],
    ['അൻവർ സാദത്ത്', 'Dr. അൻവർ സാദത്ത്'],
  ])('adds the prefix: %j', (input, want) => expect(doctorName(input)).toBe(want));

  it.each([null, undefined, '', '   '])('falls back for %j', (input) => expect(doctorName(input)).toBe('Dr. Student'));
});
