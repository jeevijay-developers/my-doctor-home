import { getCitiesForState } from "@/lib/indiaStatesCities";

// Offline pincode lookup (no network, so nothing in the CSP to open): the first
// digits of an Indian PIN identify the postal circle, which maps to a state, and
// a few metro prefixes identify the city. Best effort only: the owner can edit
// both fields afterwards, and a city is only returned if it is in our city list.

export const isValidPincode = (pin: string) => /^[1-9][0-9]{5}$/.test(pin);

const STATE_BY_PREFIX2: Record<string, string> = {
  "11": "Delhi", "12": "Haryana", "13": "Haryana", "14": "Punjab", "15": "Punjab", "17": "Himachal Pradesh",
  "18": "Jammu and Kashmir", "19": "Jammu and Kashmir",
  "20": "Uttar Pradesh", "21": "Uttar Pradesh", "22": "Uttar Pradesh", "23": "Uttar Pradesh", "24": "Uttar Pradesh",
  "25": "Uttar Pradesh", "26": "Uttar Pradesh", "27": "Uttar Pradesh", "28": "Uttar Pradesh",
  "30": "Rajasthan", "31": "Rajasthan", "32": "Rajasthan", "33": "Rajasthan", "34": "Rajasthan",
  "36": "Gujarat", "37": "Gujarat", "38": "Gujarat", "39": "Gujarat",
  "40": "Maharashtra", "41": "Maharashtra", "42": "Maharashtra", "43": "Maharashtra", "44": "Maharashtra",
  "45": "Madhya Pradesh", "46": "Madhya Pradesh", "47": "Madhya Pradesh", "48": "Madhya Pradesh", "49": "Chhattisgarh",
  "50": "Telangana", "51": "Andhra Pradesh", "52": "Andhra Pradesh", "53": "Andhra Pradesh",
  "56": "Karnataka", "57": "Karnataka", "58": "Karnataka", "59": "Karnataka",
  "60": "Tamil Nadu", "61": "Tamil Nadu", "62": "Tamil Nadu", "63": "Tamil Nadu", "64": "Tamil Nadu",
  "67": "Kerala", "68": "Kerala", "69": "Kerala",
  "70": "West Bengal", "71": "West Bengal", "72": "West Bengal", "73": "West Bengal", "74": "West Bengal",
  "75": "Odisha", "76": "Odisha", "77": "Odisha", "78": "Assam",
  "80": "Bihar", "81": "Bihar", "82": "Bihar", "83": "Jharkhand", "84": "Bihar", "85": "Bihar",
};

// Three-digit exceptions to the two-digit rule above.
const STATE_BY_PREFIX3: Record<string, string> = {
  "160": "Chandigarh", "161": "Punjab", "162": "Punjab", "163": "Punjab", "164": "Punjab", "165": "Punjab",
  "194": "Ladakh", "246": "Uttarakhand", "248": "Uttarakhand", "249": "Uttarakhand", "262": "Uttarakhand", "263": "Uttarakhand",
  "403": "Goa", "504": "Telangana", "505": "Telangana", "506": "Telangana", "507": "Telangana", "508": "Telangana", "509": "Telangana",
  "737": "Sikkim", "744": "Andaman and Nicobar Islands", "790": "Arunachal Pradesh", "791": "Arunachal Pradesh",
  "792": "Arunachal Pradesh", "793": "Meghalaya", "794": "Meghalaya", "795": "Manipur", "796": "Mizoram",
  "797": "Nagaland", "798": "Nagaland", "799": "Tripura", "396": "Dadra and Nagar Haveli and Daman and Diu",
  "813": "Jharkhand", "814": "Jharkhand", "815": "Jharkhand", "816": "Jharkhand", "822": "Jharkhand",
  "825": "Jharkhand", "826": "Jharkhand", "827": "Jharkhand", "828": "Jharkhand", "829": "Jharkhand",
  "830": "Jharkhand", "831": "Jharkhand", "832": "Jharkhand", "833": "Jharkhand", "834": "Jharkhand", "835": "Jharkhand",
};

const CITY_BY_PREFIX3: Record<string, string> = {
  "110": "New Delhi", "122": "Gurugram", "121": "Faridabad", "141": "Ludhiana", "143": "Amritsar", "144": "Jalandhar",
  "147": "Patiala", "160": "Chandigarh", "171": "Shimla", "180": "Jammu", "190": "Srinagar", "201": "Ghaziabad",
  "208": "Kanpur", "211": "Prayagraj", "221": "Varanasi", "226": "Lucknow", "248": "Dehradun", "250": "Meerut",
  "282": "Agra", "302": "Jaipur", "313": "Udaipur", "324": "Kota", "342": "Jodhpur", "360": "Rajkot", "380": "Ahmedabad",
  "390": "Vadodara", "395": "Surat", "400": "Mumbai", "403": "Panaji", "411": "Pune", "422": "Nashik", "431": "Aurangabad",
  "440": "Nagpur", "452": "Indore", "462": "Bhopal", "474": "Gwalior", "482": "Jabalpur", "492": "Raipur",
  "500": "Hyderabad", "520": "Vijayawada", "530": "Visakhapatnam", "560": "Bengaluru", "570": "Mysuru", "575": "Mangaluru",
  "580": "Hubballi", "590": "Belagavi", "600": "Chennai", "625": "Madurai", "641": "Coimbatore", "673": "Kozhikode",
  "682": "Kochi", "695": "Thiruvananthapuram", "700": "Kolkata", "711": "Howrah", "751": "Bhubaneswar", "781": "Guwahati",
  "800": "Patna", "826": "Dhanbad", "831": "Jamshedpur", "834": "Ranchi",
};

export interface PincodeLocation {
  state: string;
  city: string | null;
}

export function lookupPincode(pin: string): PincodeLocation | null {
  if (!isValidPincode(pin)) return null;
  const p3 = pin.slice(0, 3);
  const state = STATE_BY_PREFIX3[p3] ?? STATE_BY_PREFIX2[pin.slice(0, 2)];
  if (!state) return null;
  const city = CITY_BY_PREFIX3[p3];
  return { state, city: city && getCitiesForState(state).includes(city) ? city : null };
}
