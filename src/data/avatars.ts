import creatorMaleImg from "../assets/images/avatar_creator_male_1796645473630.jpg";
import hostFemaleImg from "../assets/images/avatar_host_female_1796645473870.jpg";
import editorialMentorOldImg from "../assets/images/avatar_editorial_mentor_1796645474751.jpg";
import indianPodcasterImg from "../assets/images/avatar_indian_podcaster_1796806546189.jpg";
import femaleCreatorImg from "../assets/images/avatar_female_creator_1796806546825.jpg";
import techFounderImg from "../assets/images/avatar_tech_founder_1796806547824.jpg";
import cinemaHostImg from "../assets/images/avatar_cinema_host_1796806548286.jpg";
import lifestyleAnchorImg from "../assets/images/avatar_lifestyle_anchor_1796806548432.jpg";
import editorialMentorNewImg from "../assets/images/avatar_editorial_mentor_1796806549850.jpg";
import { AvatarCalibration } from "../types";

export interface StudioAvatarPreset {
  id: string;
  label: string;
  role: string;
  category: "Creators" | "Podcast" | "Business" | "Editorial";
  outfit: string;
  src: string;
  suggestedVoiceId?: string;
  calibration: AvatarCalibration;
}

export const STUDIO_AVATAR_PRESETS: StudioAvatarPreset[] = [
  {
    id: "indian_podcaster",
    label: "Kabir",
    role: "Podcast Host",
    category: "Podcast",
    outfit: "Charcoal blazer",
    src: indianPodcasterImg,
    suggestedVoiceId: "adam",
    calibration: { mouthX: 0.5, mouthY: 0.43, mouthScale: 1.0, eyeY: 0.325 },
  },
  {
    id: "female_creator",
    label: "Meera",
    role: "Creator & Coach",
    category: "Creators",
    outfit: "Cream blazer",
    src: femaleCreatorImg,
    suggestedVoiceId: "bella",
    calibration: { mouthX: 0.5, mouthY: 0.43, mouthScale: 1.0, eyeY: 0.33 },
  },
  {
    id: "tech_founder",
    label: "Vikram",
    role: "Tech Founder",
    category: "Business",
    outfit: "Navy knit & glasses",
    src: techFounderImg,
    suggestedVoiceId: "daniel",
    calibration: { mouthX: 0.5, mouthY: 0.45, mouthScale: 1.0, eyeY: 0.335 },
  },
  {
    id: "cinema_host",
    label: "Ananya",
    role: "Storyteller",
    category: "Editorial",
    outfit: "Olive tailored coat",
    src: cinemaHostImg,
    suggestedVoiceId: "rachel",
    calibration: { mouthX: 0.5, mouthY: 0.41, mouthScale: 1.0, eyeY: 0.315 },
  },
  {
    id: "lifestyle_anchor",
    label: "Rohan",
    role: "Product Presenter",
    category: "Creators",
    outfit: "Crisp white shirt",
    src: lifestyleAnchorImg,
    suggestedVoiceId: "liam",
    calibration: { mouthX: 0.5, mouthY: 0.44, mouthScale: 1.0, eyeY: 0.33 },
  },
  {
    id: "editorial_mentor_pro",
    label: "Viktor",
    role: "Keynote Executive",
    category: "Business",
    outfit: "Charcoal suit",
    src: editorialMentorNewImg,
    suggestedVoiceId: "george",
    calibration: { mouthX: 0.5, mouthY: 0.42, mouthScale: 1.0, eyeY: 0.31 },
  },
  {
    id: "creator_male",
    label: "Aarav",
    role: "Creator",
    category: "Creators",
    outfit: "Studio casual",
    src: creatorMaleImg,
    calibration: { mouthX: 0.5, mouthY: 0.46, mouthScale: 1.0, eyeY: 0.355 },
  },
  {
    id: "host_female",
    label: "Rachel",
    role: "Podcast Host",
    category: "Podcast",
    outfit: "Studio mic look",
    src: hostFemaleImg,
    calibration: { mouthX: 0.5, mouthY: 0.44, mouthScale: 1.0, eyeY: 0.34 },
  },
  {
    id: "editorial_mentor",
    label: "George",
    role: "Narrator",
    category: "Editorial",
    outfit: "Editorial jacket",
    src: editorialMentorOldImg,
    calibration: { mouthX: 0.5, mouthY: 0.47, mouthScale: 1.0, eyeY: 0.35 },
  },
];
