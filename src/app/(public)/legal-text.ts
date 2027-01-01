// Draft privacy page and terms, in both languages. Every sentence must be true of the software as it is:
// change the text together with what it describes. No lawyer has checked them (docs/GO_LIVE.md), and they
// claim no compliance with any law. LEGAL_REVIEWED_ON removes the draft notice after that review.
import "server-only";
import type { Locale } from "@/lib/i18n";

/** The date of the lawyer's review, such as "2027-03-01". Null shows "Draft" on both pages. */
export const LEGAL_REVIEWED_ON: string | null = null;
export const LEGAL_UPDATED_ON = "2027-01-01";

export interface Part {
  title: string;
  text: string[];
}
export interface Facts {
  trialDays: number;
  graceDays: number;
  /** Runs on Vercel and Supabase, as the published site does. */
  hosted: boolean;
  /** Real email is on. */
  email: boolean;
}

const privacy: Record<Locale, (f: Facts) => Part[]> = {
  en: (f) => [
    { title: "In short", text: ["Schools use TamDan to keep their records. The school decides what it writes down about you and who may see it. TamDan keeps it for the school.", "TamDan shows no advertisements, sells no data and uses no tracking or analytics services."] },
    { title: "Who is responsible", text: ["For records about learners, families and staff: the school, university or training center. Ask them first.", "For your sign-in account and this website: the operator of TamDan, named at the end of this page."] },
    {
      title: "What is kept",
      text: [
        "Your account: name, email address, a scrambled form of your password that can't be turned back, your language, and the devices you signed in with (kind of browser and times).",
        "What a school may add: names, birth dates, contact details, emergency contacts, family links, classes, attendance, homework, results, invoices and payments, staff contracts, leave and pay, and records of the library, transport, dormitories, events and help requests. Each school uses only a part of this.",
        "A log of important actions: who did what and when, so that mistakes and misuse can be found.",
        "Your network address, for about a day, to stop people from guessing passwords.",
        "Feedback you send to TamDan: your message, your institution and role, the kind of page and the kind of device.",
      ],
    },
    { title: "Who can see it", text: ["People at the school, each only what their role needs. Another school can't see it.", "Guardians see a learner only after the school has confirmed the link, and only the parts the school allows.", "Help requests on a confidential topic are shown only to the people who answer that topic, not to the school's owner.", "The operator of TamDan sees the names, plans and invoices of institutions, and counts of how they use TamDan, such as people per role and registers per week. The operator also sees a registration document while it is being checked. In feedback the operator sees the institution and the role, not the name; the school can't see it. The people who run the servers can technically reach the database. They may do so only to repair, protect or restore it."] },
    {
      title: "Where it is",
      text: [
        f.hosted ? "The website runs at Vercel and the database is at Supabase, both in Singapore. These companies store the data for TamDan. They may also handle technical data in other countries." : "On the server of the organisation that runs this site.",
        f.email ? "Emails to you go through the email service Resend, which then knows your address and the text and may handle them in other countries. For 30 days TamDan keeps a note that an email was sent, without its link." : "This site doesn't send real email yet.",
        "If you connect Telegram, the messages for you go through Telegram. Telegram then knows your chat with our bot and the text of each message. TamDan keeps only the number of that chat, not your phone number or your Telegram name. You can disconnect at any time.",
        "The connection is encrypted. Schools are separated from each other in the database itself.",
      ],
    },
    {
      title: "Cookies and this device",
      text: ["td_session keeps you signed in, for up to 30 days.", "td_second_step is used during two-step sign-in, for 10 minutes.", "td_locale and td_theme remember your language and colours, for a year.", "The browser remembers which menus are open. If a teacher prepares a class for work without a connection, today's list is kept on that device, encrypted, until it is sent or the day ends."],
    },
    { title: "How long", text: ["TamDan doesn't delete school records by itself. The school decides how long it keeps them.", "Sign-ins that have ended are removed after about 30 days. The log of important actions stays with the school's records. Feedback is deleted a year after it was answered or read. Backups keep a copy until the operator deletes them."] },
    { title: "Your choices", text: ["See or correct: open your profile, or ask your school.", "Get a copy: your account data under Account. For school records, the owner of the school can make a copy for you.", "Erase: delete your account under Account. The school can erase a person who has left. Issued invoices, receipts, payroll and certificates stay as they are, and backups keep a copy until they are deleted."] },
    { title: "Children", text: ["Schools add children's records. A child's account needs an invitation from the school. Parents and guardians can ask the school what is kept."] },
  ],
  km: (f) => [
    { title: "សង្ខេប", text: ["សាលាប្រើ TamDan ដើម្បីរក្សាទុកកំណត់ត្រារបស់ពួកគេ។ សាលាសម្រេចថាត្រូវកត់ត្រាអ្វីអំពីអ្នក និងអ្នកណាអាចមើលបាន។ TamDan រក្សាទុកវាជូនសាលា។", "TamDan មិនបង្ហាញការផ្សាយពាណិជ្ជកម្ម មិនលក់ទិន្នន័យ ហើយមិនប្រើសេវាតាមដាន ឬវិភាគទេ។"] },
    { title: "អ្នកណាទទួលខុសត្រូវ", text: ["សម្រាប់កំណត់ត្រាអំពីសិស្ស គ្រួសារ និងបុគ្គលិក៖ សាលា សាកលវិទ្យាល័យ ឬមជ្ឈមណ្ឌលបណ្ដុះបណ្ដាល។ សូមសួរពួកគេជាមុន។", "សម្រាប់គណនីចូលរបស់អ្នក និងគេហទំព័រនេះ៖ អ្នកដំណើរការ TamDan ដែលមានឈ្មោះនៅចុងទំព័រនេះ។"] },
    {
      title: "អ្វីដែលត្រូវបានរក្សាទុក",
      text: [
        "គណនីរបស់អ្នក៖ ឈ្មោះ អាសយដ្ឋានអ៊ីមែល ពាក្យសម្ងាត់ក្នុងទម្រង់បំប្លែងដែលមិនអាចបម្លែងត្រឡប់វិញ ភាសារបស់អ្នក និងឧបករណ៍ដែលអ្នកបានប្រើចូល (ប្រភេទកម្មវិធីរុករក និងពេលវេលា)។",
        "អ្វីដែលសាលាអាចបន្ថែម៖ ឈ្មោះ ថ្ងៃខែឆ្នាំកំណើត ព័ត៌មានទំនាក់ទំនង អ្នកទាក់ទងពេលមានអាសន្ន ទំនាក់ទំនងគ្រួសារ ថ្នាក់រៀន វត្តមាន កិច្ចការ លទ្ធផល វិក្កយបត្រ និងការបង់ប្រាក់ កិច្ចសន្យា ច្បាប់ឈប់សម្រាក និងប្រាក់ខែបុគ្គលិក ព្រមទាំងកំណត់ត្រាបណ្ណាល័យ ការដឹកជញ្ជូន អន្តេវាសិកដ្ឋាន ព្រឹត្តិការណ៍ និងសំណើជំនួយ។ សាលានីមួយៗប្រើតែផ្នែកខ្លះប៉ុណ្ណោះ។",
        "កំណត់ហេតុនៃសកម្មភាពសំខាន់ៗ៖ អ្នកណាធ្វើអ្វី និងពេលណា ដើម្បីរកឃើញកំហុស និងការប្រើខុស។",
        "អាសយដ្ឋានបណ្ដាញរបស់អ្នក ប្រហែលមួយថ្ងៃ ដើម្បីការពារការទាយពាក្យសម្ងាត់។",
        "មតិយោបល់ដែលអ្នកផ្ញើទៅ TamDan៖ សាររបស់អ្នក គ្រឹះស្ថាន និងតួនាទីរបស់អ្នក ប្រភេទទំព័រ និងប្រភេទឧបករណ៍។",
      ],
    },
    { title: "អ្នកណាអាចមើលបាន", text: ["មនុស្សនៅសាលា ម្នាក់ៗមើលបានតែអ្វីដែលតួនាទីរបស់គេត្រូវការ។ សាលាផ្សេងមិនអាចមើលបានទេ។", "អាណាព្យាបាលមើលឃើញសិស្សបាន លុះត្រាតែសាលាបានបញ្ជាក់ទំនាក់ទំនង ហើយមើលបានតែផ្នែកដែលសាលាអនុញ្ញាត។", "សំណើជំនួយលើប្រធានបទសម្ងាត់ បង្ហាញតែចំពោះអ្នកដែលឆ្លើយប្រធានបទនោះ មិនបង្ហាញម្ចាស់សាលាទេ។", "អ្នកដំណើរការ TamDan មើលឃើញឈ្មោះ គម្រោង និងវិក្កយបត្ររបស់គ្រឹះស្ថាន និងចំនួននៃការប្រើប្រាស់ TamDan ដូចជាចំនួនមនុស្សក្នុងតួនាទីនីមួយៗ និងចំនួនបញ្ជីវត្តមានក្នុងមួយសប្តាហ៍។ អ្នកដំណើរការក៏ឃើញឯកសារចុះបញ្ជីនៅពេលកំពុងពិនិត្យ។ ក្នុងមតិយោបល់ អ្នកដំណើរការឃើញគ្រឹះស្ថាន និងតួនាទី មិនឃើញឈ្មោះទេ ហើយសាលាមិនអាចមើលមតិយោបល់នោះបានទេ។ អ្នកថែទាំម៉ាស៊ីនមេអាចចូលដល់មូលដ្ឋានទិន្នន័យតាមបច្ចេកទេស។ ពួកគេអាចធ្វើដូច្នេះបានតែដើម្បីជួសជុល ការពារ ឬស្ដារវាឡើងវិញប៉ុណ្ណោះ។"] },
    {
      title: "ទិន្នន័យនៅទីណា",
      text: [
        f.hosted ? "គេហទំព័រដំណើរការនៅ Vercel ហើយមូលដ្ឋានទិន្នន័យនៅ Supabase ទាំងពីរក្នុងប្រទេសសិង្ហបុរី។ ក្រុមហ៊ុនទាំងនេះរក្សាទុកទិន្នន័យជូន TamDan។ ពួកគេក៏អាចដំណើរការទិន្នន័យបច្ចេកទេសក្នុងប្រទេសផ្សេងដែរ។" : "នៅលើម៉ាស៊ីនមេរបស់អង្គភាពដែលដំណើរការគេហទំព័រនេះ។",
        f.email ? "អ៊ីមែលដែលផ្ញើទៅអ្នកឆ្លងកាត់សេវាអ៊ីមែល Resend។ ពេលនោះសេវានេះដឹងអាសយដ្ឋាន និងអត្ថបទអ៊ីមែល ហើយអាចដំណើរការវានៅប្រទេសផ្សេង។ TamDan រក្សាទុកកំណត់ចំណាំថាបានផ្ញើអ៊ីមែលរយៈពេល 30 ថ្ងៃ ដោយមិនរក្សាទុកតំណក្នុងនោះទេ។" : "គេហទំព័រនេះមិនទាន់ផ្ញើអ៊ីមែលពិតប្រាកដទេ។",
        "បើអ្នកភ្ជាប់ Telegram សារសម្រាប់អ្នកឆ្លងកាត់ Telegram។ ពេលនោះ Telegram ដឹងអំពីការជជែករបស់អ្នកជាមួយបតរបស់យើង និងអត្ថបទនៃសារនីមួយៗ។ TamDan រក្សាទុកតែលេខនៃការជជែកនោះ មិនរក្សាទុកលេខទូរសព្ទ ឬឈ្មោះ Telegram របស់អ្នកទេ។ អ្នកអាចផ្ដាច់បានគ្រប់ពេល។",
        "ការតភ្ជាប់ត្រូវបានអ៊ិនគ្រីប។ សាលានីមួយៗត្រូវបានបំបែកពីគ្នានៅក្នុងមូលដ្ឋានទិន្នន័យផ្ទាល់។",
      ],
    },
    { title: "ខូគី និងឧបករណ៍នេះ", text: ["td_session រក្សាការចូលរបស់អ្នក រហូតដល់ 30 ថ្ងៃ។", "td_second_step ប្រើពេលចូលពីរជំហាន រយៈពេល 10 នាទី។", "td_locale និង td_theme ចងចាំភាសា និងពណ៌របស់អ្នក រយៈពេលមួយឆ្នាំ។", "កម្មវិធីរុករកចងចាំថាម៉ឺនុយណាបើក។ បើគ្រូរៀបចំថ្នាក់សម្រាប់ធ្វើការដោយគ្មានអ៊ីនធឺណិត បញ្ជីថ្ងៃនេះត្រូវបានរក្សាទុកលើឧបករណ៍នោះដោយអ៊ិនគ្រីប រហូតដល់បានផ្ញើ ឬចប់ថ្ងៃ។"] },
    { title: "រយៈពេលប៉ុន្មាន", text: ["TamDan មិនលុបកំណត់ត្រាសាលាដោយខ្លួនឯងទេ។ សាលាសម្រេចថារក្សាទុករយៈពេលប៉ុន្មាន។", "ការចូលដែលបានបញ្ចប់ ត្រូវបានលុបក្រោយប្រហែល 30 ថ្ងៃ។ កំណត់ហេតុនៃសកម្មភាពសំខាន់ៗនៅជាមួយកំណត់ត្រារបស់សាលា។ មតិយោបល់ត្រូវបានលុបមួយឆ្នាំក្រោយពេលបានឆ្លើយ ឬបានអាន។ ការបម្រុងទុករក្សាច្បាប់ចម្លងរហូតដល់អ្នកដំណើរការលុបវា។"] },
    { title: "ជម្រើសរបស់អ្នក", text: ["មើល ឬកែ៖ បើកប្រវត្តិរូបរបស់អ្នក ឬសួរសាលារបស់អ្នក។", "យកច្បាប់ចម្លង៖ ទិន្នន័យគណនីរបស់អ្នកនៅក្នុងផ្នែកគណនី។ សម្រាប់កំណត់ត្រាសាលា ម្ចាស់សាលាអាចធ្វើច្បាប់ចម្លងជូនអ្នក។", "លុប៖ លុបគណនីរបស់អ្នកក្នុងផ្នែកគណនី។ សាលាអាចលុបបុគ្គលដែលបានចាកចេញ។ វិក្កយបត្រ បង្កាន់ដៃ បញ្ជីប្រាក់ខែ និងវិញ្ញាបនបត្រដែលបានចេញ នៅដដែល ហើយការបម្រុងទុកនៅមានច្បាប់ចម្លងរហូតដល់ត្រូវបានលុប។"] },
    { title: "កុមារ", text: ["សាលាបន្ថែមកំណត់ត្រារបស់កុមារ។ គណនីរបស់កុមារត្រូវការការអញ្ជើញពីសាលា។ ឪពុកម្ដាយ និងអាណាព្យាបាលអាចសួរសាលាថាមានអ្វីត្រូវបានរក្សាទុក។"] },
  ],
};

const terms: Record<Locale, (f: Facts) => Part[]> = {
  en: (f) => [
    { title: "What TamDan is", text: ["TamDan is a website for schools, universities and training centers to keep records about learners, staff, classes and money.", "These terms are between the operator of TamDan, named at the end of this page, and the institution that uses it. People with an account follow them too."] },
    { title: "Your account", text: ["Give your real name and an email address you can read. Keep your password to yourself. You answer for what is done with your account.", "Tell your school or the operator at once when someone else has used your account."] },
    { title: "What an institution promises", text: ["It may record the data it enters, and it has told the people concerned, or their guardians, where that is needed.", "It gives each person only the role they need, and ends access when someone leaves.", "It checks its own results, invoices, payroll and certificates. TamDan calculates from what is entered and doesn't know the rules of any country."] },
    { title: "What isn't allowed", text: ["Looking at records without a reason, breaking into other accounts, disturbing the service, or uploading harmful or illegal files.", "The school can end a person's access, and the operator can suspend the workspace."] },
    { title: "Plans and payment", text: [`A new institution can use everything for ${f.trialDays} days free of charge. After a trial or a paid period there are ${f.graceDays} more days of normal use.`, "After that the workspace becomes read-only until a plan is chosen. Nothing is deleted, and records can always be read and exported.", "Prices are on the page Plans and prices. A price that was agreed for a period doesn't change during that period."] },
    { title: "Your data stays yours", text: ["The institution's records belong to the institution. The operator uses them only to run TamDan, as the privacy page says."] },
    { title: "What TamDan can't promise", text: ["The website can be unavailable or contain mistakes. Keep your own copies of important lists.", "TamDan is no emergency service. Boarding lists and help requests don't replace a phone call.", "Card, bank and KHQR payments, email, phone and Telegram messages work only where the page doesn't call them a test or simulated."] },
    { title: "Ending", text: ["You can delete your account at any time. An institution can stop at any time, after it has exported its records.", "If these terms change, the date below changes too, and owners are told before it matters."] },
  ],
  km: (f) => [
    { title: "TamDan ជាអ្វី", text: ["TamDan ជាគេហទំព័រសម្រាប់សាលា សាកលវិទ្យាល័យ និងមជ្ឈមណ្ឌលបណ្ដុះបណ្ដាល ដើម្បីរក្សាទុកកំណត់ត្រាអំពីសិស្ស បុគ្គលិក ថ្នាក់រៀន និងប្រាក់។", "លក្ខខណ្ឌទាំងនេះគឺរវាងអ្នកដំណើរការ TamDan ដែលមានឈ្មោះនៅចុងទំព័រនេះ និងគ្រឹះស្ថានដែលប្រើវា។ អ្នកមានគណនីក៏ត្រូវគោរពតាមដែរ។"] },
    { title: "គណនីរបស់អ្នក", text: ["សូមប្រើឈ្មោះពិត និងអាសយដ្ឋានអ៊ីមែលដែលអ្នកអាចអានបាន។ កុំប្រាប់ពាក្យសម្ងាត់ដល់អ្នកដទៃ។ អ្នកទទួលខុសត្រូវចំពោះអ្វីដែលធ្វើដោយគណនីរបស់អ្នក។", "សូមប្រាប់សាលា ឬអ្នកដំណើរការភ្លាមៗ បើមានអ្នកផ្សេងបានប្រើគណនីរបស់អ្នក។"] },
    { title: "អ្វីដែលគ្រឹះស្ថានសន្យា", text: ["គ្រឹះស្ថានមានសិទ្ធិកត់ត្រាទិន្នន័យដែលខ្លួនបញ្ចូល ហើយបានប្រាប់សាមីខ្លួន ឬអាណាព្យាបាល នៅពេលចាំបាច់។", "ផ្ដល់ឱ្យម្នាក់ៗតែតួនាទីដែលត្រូវការ ហើយបញ្ចប់សិទ្ធិចូលពេលមានអ្នកចាកចេញ។", "ពិនិត្យលទ្ធផល វិក្កយបត្រ បញ្ជីប្រាក់ខែ និងវិញ្ញាបនបត្ររបស់ខ្លួន។ TamDan គណនាពីអ្វីដែលបានបញ្ចូល ហើយមិនស្គាល់វិធានរបស់ប្រទេសណាមួយទេ។"] },
    { title: "អ្វីដែលមិនអនុញ្ញាត", text: ["មើលកំណត់ត្រាដោយគ្មានហេតុផល ចូលគណនីអ្នកដទៃ រំខានសេវា ឬបង្ហោះឯកសារដែលបង្កគ្រោះថ្នាក់ ឬខុសច្បាប់។", "សាលាអាចបញ្ចប់សិទ្ធិចូលរបស់បុគ្គល ហើយអ្នកដំណើរការអាចផ្អាកកន្លែងធ្វើការ។"] },
    { title: "គម្រោង និងការបង់ប្រាក់", text: [`គ្រឹះស្ថានថ្មីអាចប្រើអ្វីៗទាំងអស់ដោយឥតគិតថ្លៃរយៈពេល ${f.trialDays} ថ្ងៃ។ ក្រោយការសាកល្បង ឬរយៈពេលដែលបានបង់ប្រាក់ មាន ${f.graceDays} ថ្ងៃទៀតសម្រាប់ប្រើធម្មតា។`, "បន្ទាប់មក កន្លែងធ្វើការអាចតែអានប៉ុណ្ណោះ រហូតដល់ជ្រើសរើសគម្រោង។ គ្មានអ្វីត្រូវបានលុបទេ ហើយកំណត់ត្រាតែងតែអាចអាន និងនាំចេញបាន។", "តម្លៃមាននៅលើទំព័រគម្រោង និងតម្លៃ។ តម្លៃដែលបានព្រមព្រៀងសម្រាប់រយៈពេលមួយ មិនផ្លាស់ប្ដូរក្នុងរយៈពេលនោះទេ។"] },
    { title: "ទិន្នន័យនៅតែជារបស់អ្នក", text: ["កំណត់ត្រារបស់គ្រឹះស្ថានជាកម្មសិទ្ធិរបស់គ្រឹះស្ថាន។ អ្នកដំណើរការប្រើវាតែដើម្បីដំណើរការ TamDan ដូចដែលទំព័រឯកជនភាពបាននិយាយ។"] },
    { title: "អ្វីដែល TamDan មិនអាចសន្យា", text: ["គេហទំព័រអាចមិនដំណើរការ ឬមានកំហុស។ សូមរក្សាច្បាប់ចម្លងបញ្ជីសំខាន់ៗដោយខ្លួនឯង។", "TamDan មិនមែនជាសេវាសង្គ្រោះបន្ទាន់ទេ។ បញ្ជីឡើងរថយន្ត និងសំណើជំនួយ មិនជំនួសការហៅទូរសព្ទទេ។", "ការបង់ប្រាក់តាមកាត ធនាគារ និង KHQR អ៊ីមែល សារទូរសព្ទ និងសារ Telegram ដំណើរការពិតតែនៅកន្លែងដែលទំព័រមិនហៅវាថាជាការសាកល្បង ឬការក្លែងធ្វើ។"] },
    { title: "ការបញ្ចប់", text: ["អ្នកអាចលុបគណនីរបស់អ្នកបានគ្រប់ពេល។ គ្រឹះស្ថានអាចឈប់ប្រើបានគ្រប់ពេល បន្ទាប់ពីបាននាំចេញកំណត់ត្រារបស់ខ្លួន។", "បើលក្ខខណ្ឌទាំងនេះផ្លាស់ប្ដូរ កាលបរិច្ឆេទខាងក្រោមក៏ផ្លាស់ប្ដូរ ហើយម្ចាស់គ្រឹះស្ថាននឹងត្រូវបានប្រាប់មុនពេលវាមានប្រសិទ្ធភាព។"] },
  ],
};

export const LEGAL = { privacy, terms };
