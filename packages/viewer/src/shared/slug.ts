/** 폴더 이름이자 뷰어가 복사하는 명령의 인자라서 공백이나 따옴표가 끼지 않게 좁힌다 */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const isValidSlug = (slug: string | undefined): slug is string =>
  typeof slug === 'string' && SLUG_PATTERN.test(slug);
