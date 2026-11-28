import {Tag, ShoppingBasket, ShoppingCart, Utensils, Coffee, BusFront, Car, Bike, TrainFront, Fuel, House, Armchair, Shirt, HeartPulse, Pill, PawPrint, Gamepad2, Headphones, Film, Music, Laptop, Smartphone, BookOpen, Dumbbell, Mountain, Luggage, Plane, Gift, Wrench, Wallet, Camera, Ellipsis} from 'lucide';
export const catalogue={
  'tag': [Tag, 'Метка'],
  'shopping-basket': [ShoppingBasket, 'Корзина'],
  'shopping-cart': [ShoppingCart, 'Тележка'],
  'utensils': [Utensils, 'Приборы'],
  'coffee': [Coffee, 'Кофе'],
  'bus-front': [BusFront, 'Автобус'],
  'car': [Car, 'Автомобиль'],
  'bike': [Bike, 'Велосипед'],
  'train-front': [TrainFront, 'Поезд'],
  'fuel': [Fuel, 'Топливо'],
  'house': [House, 'Дом'],
  'armchair': [Armchair, 'Кресло'],
  'shirt': [Shirt, 'Одежда'],
  'heart-pulse': [HeartPulse, 'Сердце'],
  'pill': [Pill, 'Лекарства'],
  'paw-print': [PawPrint, 'Лапа'],
  'gamepad-2': [Gamepad2, 'Игры'],
  'headphones': [Headphones, 'Наушники'],
  'film': [Film, 'Кино'],
  'music': [Music, 'Музыка'],
  'laptop': [Laptop, 'Ноутбук'],
  'smartphone': [Smartphone, 'Телефон'],
  'book-open': [BookOpen, 'Книга'],
  'dumbbell': [Dumbbell, 'Спорт'],
  'mountain': [Mountain, 'Горы'],
  'luggage': [Luggage, 'Багаж'],
  'plane': [Plane, 'Самолёт'],
  'gift': [Gift, 'Подарок'],
  'wrench': [Wrench, 'Инструмент'],
  'wallet': [Wallet, 'Кошелёк'],
  'camera': [Camera, 'Камера'],
  'ellipsis': [Ellipsis, 'Другое']
};
export const builtinIcons={'Продукты':'shopping-basket','Кафе и рестораны':'utensils','Транспорт':'bus-front','Дом и быт':'house','Здоровье':'heart-pulse','Кот':'paw-print','Развлечения':'gamepad-2','Другое':'ellipsis'};
export function glyph(id){
  const [nodes]=catalogue[id];
  const content=nodes.map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('');
  return '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'+content+'</svg>';
}
