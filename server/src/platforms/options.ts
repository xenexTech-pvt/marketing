// What a person chooses for one platform when they make an own post. Kept in the draft's content, so the approval covers it.
export type PostOptions = {
  youtube?: { title: string; visibility: 'public' | 'unlisted' | 'private'; /** The law's question, answered by the person for each video. */ madeForKids: boolean };
  tiktok?: { comments: boolean; duet: boolean; stitch: boolean; /** Labelled "Promotional content". */ ownBrand: boolean; /** Labelled "Paid partnership". */ paidPartnership: boolean };
};
/** YouTube's limit on a title, in characters. */
export const YOUTUBE_TITLE_MAX = 100;
