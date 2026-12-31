// 100 popular names for men and 100 for women from all over the world. Each country's most popular names, from Wikipedia by way of
// github.com/sigpwned/popular-names-by-country-dataset (CC0), ranked by how many people live there.
// The last few are not from there. They are as likely as any other.
const NAMES = `
Muhammad, Muchen, Shivansh, Haoyu, Dhruv, Mingze, James, Kabir, Yichen, Noah, Vedant, Yuze, Ali, Kiaan, Haoran, José, Aarav, Yize,
Mateo, Artem, Arjun, Yuxuan, Krishna, Ahmed, John, Santiago, Viraj, Muyang, Hussain, Liam, Omar, Aoi, Jacob, Robert, João, Léo,
William, Gabriel, Amir-Ali, Oliver, Youssef, David, Matías, Abdul, Mehmet, Michael, Aleksandr, Lucas, Abdullah, Sebastián, Antônio,
Mikhail, Somchai, Mustafa, Francisco, Arthur, Lethabo, Bilal, Sō, Leonardo, Nathaniel, Seo-jun, Richard, Markel, Carlos, Thiago,
Henry, Thomas, Charles, Hasan, Usman, Ao, Emiliano, Martín, Joseph, Theodore, Antoni, Ibrahim, Matvey, Somsak, George, Theo, Adam,
Zahid, Paulo, Syed, Benjamin, Juan, Lubanzi, Elias, Nagi, Shahid, Daniel, Pedro, Mahmoud, Alessandro, Timofey, Ezekiel, Diego,
Ivan,

Aditi, Ruoxi, Inaya, Yinuo, Fatima, Sofía, Aarya, Yihan, Kiara, Maria, Zihan, Mary, Aadhya, Yimo, Vamika, Yutong, Emma, Pari,
Xinyi, Patricia, Olivia, Mia, Jiya, Yuxi, Mehar, Yeva, Amayra, Himari, Fozia, Maryam, Althea, Shaimaa, Linda, Ana, Anna, Amelia,
Isabella, Emilia, Victoria, Barbara, Bismah, Ayşe, Valentina, Sara, Elizabeth, Francisca, Charlotte, Jade, Camila, Ava, Zainab,
Melokuhle, Hinata, Sobia, Angel, Jennifer, Zahra, Antonella, Alice, Antônia, Ji-an, Farrah, Ane, Imene, Maha, Regina, Adriana,
Susan, Samantha, Hina, Isla, Anastasiya, Aya, Inès, Margaret, Nur, Farzana, Juliana, Dorothy, Nora, Alisa, María José, Mila,
Omphile, Reem, Rin, Lina, Helma, Aurora, Marcia, Shristi, Emine, Sakeena, Louise, Ella, Hanna, Fernanda, Chloe, Ximena, Luciana,

The Doctor of Poop, The Machine, Finger, Sea Salt, Cutie, Queen, Batman, _Insert_Name_
`.trim().split(/,\s+/);
