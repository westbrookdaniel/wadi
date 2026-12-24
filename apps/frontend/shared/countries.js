// Country names as addons and people write them. The first is the one shown, the second how its titles are described.
// "English" is missing because it is mostly said of the language, which is no country.
const COUNTRIES = [
  ['Argentina', 'Argentinian', 'Argentine'], ['Australia', 'Australian', 'Aussie'], ['Austria', 'Austrian'], ['Belgium', 'Belgian'], ['Brazil', 'Brazilian'],
  ['Canada', 'Canadian'], ['Chile', 'Chilean'], ['China', 'Chinese'], ['Colombia', 'Colombian'], ['Czech Republic', 'Czech', 'Czechia'], ['Denmark', 'Danish'],
  ['Egypt', 'Egyptian'], ['Finland', 'Finnish'], ['France', 'French'], ['Germany', 'German', 'West Germany'], ['Greece', 'Greek'], ['Hong Kong', 'Cantonese'],
  ['Hungary', 'Hungarian'], ['Iceland', 'Icelandic'], ['India', 'Indian', 'Bollywood'], ['Indonesia', 'Indonesian'], ['Iran', 'Iranian', 'Persian'], ['Ireland', 'Irish'],
  ['Israel', 'Israeli'], ['Italy', 'Italian'], ['Japan', 'Japanese'], ['Mexico', 'Mexican'], ['Netherlands', 'Dutch', 'The Netherlands'], ['New Zealand', 'New Zealander', 'Kiwi'],
  ['Nigeria', 'Nigerian', 'Nollywood'], ['Norway', 'Norwegian'], ['Philippines', 'Filipino'], ['Poland', 'Polish'], ['Portugal', 'Portuguese'], ['Romania', 'Romanian'],
  ['Russia', 'Russian'], ['South Africa', 'South African'], ['South Korea', 'Korean', 'Korea', 'Republic of Korea', 'South Korean'], ['Spain', 'Spanish'], ['Sweden', 'Swedish'],
  ['Switzerland', 'Swiss'], ['Taiwan', 'Taiwanese'], ['Thailand', 'Thai'], ['Turkey', 'Turkish', 'Türkiye'], ['Ukraine', 'Ukrainian'],
  ['United Kingdom', 'British', 'UK', 'GB', 'Great Britain', 'Britain', 'England'], ['United States', 'American', 'USA', 'US', 'United States of America', 'America', 'Hollywood'], ['Vietnam', 'Vietnamese'],
]
const byName = new Map(COUNTRIES.flatMap(names => names.map(name => [name.toLowerCase(), names[0]])))
/** One name for each country, however it was written, or undefined for something that is not one we know. */
export const countryNamed = value => byName.get(value.trim().toLowerCase())
export const countries = COUNTRIES.map(([name, ...others]) => ({ name, others }))
